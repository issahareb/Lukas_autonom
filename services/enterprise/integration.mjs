import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { chromium } from "playwright";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync } from "node:fs";

const url = new URL(process.env.ADMIN_DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(url.hostname));
const admin = new pg.Client({ connectionString: url.href });
const servers = [];
const secret = () => randomBytes(32).toString("base64url");
let browser,
  passed = 0;
function check(name, condition) {
  assert.ok(condition, name);
  console.log("PASS", name);
  passed++;
}
async function create(port) {
  const tenant = "it-" + randomUUID(),
    db = tenant.replaceAll("-", "") + "_test";
  await admin.query("CREATE DATABASE " + db);
  const u = new URL(url);
  u.pathname = "/" + db;
  const env = {
    ...process.env,
    PORT: String(port),
    ENTERPRISE_BIND_HOST: "127.0.0.1",
    ENTERPRISE_BOOTSTRAP_TOKEN: secret(),
    ENTERPRISE_ISOLATED_DB: "true",
    ENTERPRISE_TENANT: tenant,
    DATABASE_URL: u.href,
    ENTERPRISE_PUBLIC_REFERENCES: "false",
    ENTERPRISE_ALLOWED_MODELS: "local:qwen",
    ENTERPRISE_USER_RUNS: "1",
    NODE_ENV: "production",
  };
  const client = new pg.Client({ connectionString: u.href });
  const instance = { db, client, env, origin: "http://127.0.0.1:" + port };
  servers.push(instance);
  await client.connect();
  const provision = () =>
    spawnSync(process.execPath, ["services/enterprise/provision.mjs"], {
      env,
      stdio: "inherit",
    }).status;
  assert.equal(provision(), 0);
  if (servers.length === 1) check("migration idempotent", provision() === 0);
  instance.proc = spawn(process.execPath, ["services/enterprise/server.mjs"], {
    env,
    stdio: "inherit",
  });
  for (let i = 0; i < 60; i++) {
    if ((await fetch(instance.origin + "/health").catch(() => null))?.ok)
      return instance;
    await delay(250);
  }
  throw Error("Server failed");
}
async function request(instance, path, body, cookie) {
  const r = await fetch(instance.origin + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: r.status,
    data: await r.json(),
    cookie: r.headers.get("set-cookie")?.split(";")[0],
  };
}
async function login(instance, code, width) {
  const page = await browser.newPage({
    viewport: { width, height: 820 },
    isMobile: width < 500,
    hasTouch: width < 500,
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => console.error(e.name, e.message.slice(0, 100)));
  page.setDefaultTimeout(10000);
  await page.goto(instance.origin);
  await page.fill("#key", code);
  await page.click("#signin");
  await page.waitForSelector("#workspace");
  await page.click("#themeToggle");
  check(
    "theme " + width,
    await page.evaluate(
      () => document.documentElement.dataset.theme === "dark",
    ),
  );
  check(
    "no horizontal overflow " + width,
    await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
  );
  return page;
}
try {
  await admin.connect();
  const a = await create(18113),
    b = await create(18114);
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
  });
  const mismatch = spawnSync(
    process.execPath,
    ["services/enterprise/provision.mjs"],
    {
      env: { ...a.env, ENTERPRISE_TENANT: b.env.ENTERPRISE_TENANT },
      encoding: "utf8",
    },
  );
  check(
    "provisioning mismatch denied",
    mismatch.status !== 0 && mismatch.stderr.includes("Workspace mismatch"),
  );
  const old = await request(b, "activate", {
    code: b.env.ENTERPRISE_BOOTSTRAP_TOKEN,
  });
  const fresh = secret();
  const rotate = spawnSync(
    process.execPath,
    ["services/enterprise/rotate.mjs"],
    {
      env: { ...b.env, ENTERPRISE_BOOTSTRAP_TOKEN: fresh },
    },
  );
  check(
    "bootstrap rotation",
    old.status === 200 &&
      rotate.status === 0 &&
      (await request(b, "state", null, old.cookie)).status === 401 &&
      (await request(b, "activate", { code: fresh })).status === 200,
  );
  const page = await login(a, a.env.ENTERPRISE_BOOTSTRAP_TOKEN, 1366);
  const cookie =
    "__Host-lukas=" +
    (await page.context().cookies()).find((c) => c.name === "__Host-lukas")
      .value;
  const flags = (await page.context().cookies()).find(
    (c) => c.name === "__Host-lukas",
  );
  check(
    "session flags",
    flags.httpOnly && flags.secure && flags.sameSite === "Strict",
  );
  const cross = await fetch(a.origin + "/api/jobs", {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/json",
      "sec-fetch-site": "cross-site",
    },
    body: "{}",
  });
  check("cross-site denial", cross.status === 415);
  const unsigned = await fetch(a.origin + "/teams/messages", {
    method: "POST",
    body: "{}",
  });
  check("unsigned Teams denied", unsigned.status === 401);
  const owner = (path, body) => request(a, path, body, cookie);
  check(
    "tenant boundary",
    (await request(b, "state", null, cookie)).status === 401,
  );
  check(
    "bootstrap consumed",
    (await request(a, "activate", { code: a.env.ENTERPRISE_BOOTSTRAP_TOKEN }))
      .status === 401,
  );
  await page.click("#teamNav");
  await page.fill("#personName", "Integration " + a.db);
  await page.click("#invite");
  await page.waitForFunction(() =>
    document.querySelector("#tokenOut").textContent.startsWith("Einmalcode"),
  );
  const employee = await login(
    a,
    (await page.textContent("#tokenOut")).split(" ").at(-1),
    390,
  );
  const ec =
    "__Host-lukas=" +
    (await employee.context().cookies()).find((c) => c.name === "__Host-lukas")
      .value;
  const staff = (path, body) => request(a, path, body, ec);
  check("team hidden on mobile", !(await employee.isVisible("#team")));
  check("no admin API", (await staff("users", { name: "x" })).status === 403);
  const uid = (await staff("state")).data.user.id;
  const doc = {
    title: "pr38-verification.md",
    source: "obsidian:docs/pr38-verification.md",
    roles: [],
    content: readFileSync("docs/pr38-verification.md", "utf8"),
  };
  const {
    data: { id },
  } = await owner("docs", doc);
  check(
    "private export denied",
    id && (await staff("export", { id })).status === 404,
  );
  check(
    "vault traversal denied",
    (await owner("docs", { ...doc, source: "obsidian:../a.md" })).status ===
      400,
  );
  doc.userIds = [uid];
  await owner("docs", doc);
  await owner("docs", doc);
  const exported = (await staff("export", { id })).data;
  check(
    "incremental reimport and ACL",
    exported.version === 2 && exported.content === doc.content,
  );
  await employee.click("#refresh");
  await employee.waitForSelector("#documents button");
  const download = employee.waitForEvent("download");
  await employee.click("#documents button");
  check("mobile download", (await download).suggestedFilename() === doc.title);
  await owner("docs/delete", { id });
  check(
    "document cascade",
    (await staff("export", { id })).status === 404 &&
      (await a.client.query("select from enterprise_chunks")).rowCount === 0,
  );
  const task = {
    agent: "knowledge",
    query: "Prüfe den PR-38-Bericht.",
    due: new Date(Date.now() + 3600000),
  };
  const job = (await staff("jobs", task)).data;
  check(
    "job IDOR",
    (await owner("control", { id: job.id, action: "cancel" })).status === 409,
  );
  for (const action of ["pause", "resume", "cancel"])
    check(
      action,
      (await staff("control", { id: job.id, action })).status === 200,
    );
  check("no idle model calls", (await staff("state")).data.runs.length === 0);
  check(
    "provider denied",
    (await staff("run", { ...task, model: "openai:unauthorized" })).status ===
      422,
  );
  check(
    "private tools denied",
    (await staff("run", { ...task, agent: "execute_on_host" })).status === 422,
  );
  const gate = (await staff("jobs", { ...task, approval: true })).data;
  check(
    "no cross-user approval",
    (await owner("control", { id: gate.id, action: "approve" })).status === 409,
  );
  check(
    "one-time approval",
    (await staff("control", { id: gate.id, action: "approve" })).status ===
      200 &&
      (await staff("control", { id: gate.id, action: "approve" })).status ===
        409,
  );
  const race = await Promise.all(
    Array.from({ length: 6 }, () =>
      owner("users", {
        name: "Concurrent",
        agents: ["knowledge"],
        role: "employee",
      }),
    ),
  );
  const code = race[0].data.token;
  const activated = await Promise.all(
    Array.from({ length: 6 }, () => request(a, "activate", { code })),
  );
  check(
    "atomic activation",
    activated.filter((x) => x.status === 200).length === 1,
  );
  await a.client.query(
    "UPDATE enterprise_users SET issued_at=now()-interval '25 hours' WHERE id=$1",
    [race[1].data.id],
  );
  check(
    "expired activation",
    (await request(a, "activate", { code: race[1].data.token })).status === 401,
  );
  const expired = (await staff("jobs", task)).data;
  await a.client.query(
    "UPDATE enterprise_jobs SET state='running',lease=now()-interval '30 seconds' WHERE id=$1",
    [expired.id],
  );
  const pending = (await staff("jobs", task)).data;
  for (let i = 0; i < 24; i++) {
    if (
      (await staff("state")).data.jobs.find((j) => j.id === expired.id)
        .state === "uncertain"
    )
      break;
    await delay(500);
  }
  check(
    "expired lease quarantined",
    (await staff("state")).data.jobs.find((j) => j.id === expired.id).state ===
      "uncertain",
  );
  await owner("users/update", {
    id: uid,
    role: "employee",
    active: false,
    agents: [],
  });
  check("session revoked", (await staff("state")).status === 401);
  check(
    "job revoked",
    (
      await a.client.query("select state from enterprise_jobs where id=$1", [
        pending.id,
      ])
    ).rows[0].state === "canceled",
  );
  const profile = {
    id: "knowledge",
    models: ["local:qwen"],
    rounds: 5,
    automation: true,
    instruction: "",
    skill: "",
  };
  check(
    "unapproved model in agent rejected",
    (await owner("agents", { ...profile, models: ["openai:unauthorized"] }))
      .status === 400,
  );
  check(
    "untrusted skill rejected",
    (
      await owner("agents", {
        ...profile,
        skill:
          "---\nname: test\ndescription: test\nallowed-tools: Bash\n---\nrun",
      })
    ).status === 400,
  );
  check("save agent policy", (await owner("agents", profile)).status === 200);
  if (process.env.ENTERPRISE_TEST_MODEL === "1") {
    await owner("docs", doc);
    const j = await owner("jobs", {
      agent: "orchestrator",
      criterion: "source",
      repeatMinutes: 60,
      query:
        "Delegiere über delegate an knowledge den Auftrag: Rufe search_knowledge mit der Suchanfrage '12 gleichgewichtete Fälle Schema-Bytes' auf. Nenne aus PR-38 die Anzahl Schema-Bytes vorher und nachher mit Quellen-ID. Antworte kurz.",
    });
    assert.equal(j.status, 202);
    for (let i = 0; i < 135; i++) {
      await delay(2000);
      const state = (await owner("state")).data;
      const current = state.jobs.find((row) => row.id === j.data.id);
      if (["queued", "running"].includes(current.state)) continue;
      console.log(
        current.state,
        state.steps.map((s) => [
          s.agent,
          s.operation,
          s.status,
          s.usage?.rein,
          s.usage?.raus,
        ]),
      );
      check(
        "live scheduled delegation",
        current.state === "completed" &&
          state.steps.some(
            (s) =>
              s.agent === "knowledge" &&
              s.operation === "search_knowledge" &&
              s.status === "connected",
          ) &&
          state.steps.some(
            (s) => s.agent === "orchestrator" && s.usage?.measured,
          ),
      );
      check(
        "grounded result",
        /127[.,]?360/.test(current.result) && /30[.,]?991/.test(current.result),
      );
      break;
    }
    const stopped = await owner("run", {
      agent: "knowledge",
      query: "Rufe den Bericht erneut ab.",
    });
    check(
      "budget stops before second run",
      stopped.status === 422 &&
        stopped.data.error.includes("Auftragsbudget") &&
        (await owner("state")).data.runs.length === 1,
    );
    const final = (await owner("state")).data.jobs;
    check(
      "scheduled successor once",
      final.filter((j) => j.state === "queued").length === 1 &&
        final.filter((j) => j.state === "completed").length === 1,
    );
  }
  await b.client.query("update enterprise_workspace set expires=now()");
  check(
    "workspace expiration",
    (await request(b, "activate", { code: b.env.ENTERPRISE_BOOTSTRAP_TOKEN }))
      .status === 403,
  );
  console.log("Passed", passed);
} finally {
  await browser?.close();
  for (const { proc, client, db } of servers) {
    proc?.kill();
    await client.end();
    if (/^it[a-f0-9]{32}_test$/.test(db))
      await admin.query("DROP DATABASE " + db + " WITH (FORCE)");
  }
  await admin.end();
}
