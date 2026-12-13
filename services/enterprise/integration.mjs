import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
const seen = [];
const mock =
  process.env.ENTERPRISE_TEST_MODEL === "1"
    ? null
    : createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        const payload = JSON.parse(body);
        seen.push(payload);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            model: payload.model,
            choices: [
              {
                finish_reason: "stop",
                message: {
                  role: "assistant",
                  content:
                    payload.model === "qa-review"
                      ? body.includes("QA-Invalid")
                        ? "invalid"
                        : JSON.stringify({
                            pass: !body.includes("QA-Reject"),
                            reason: body.includes("QA-Reject")
                              ? "unsupported"
                              : "ok",
                            routine: ["scope", "outcome"],
                          })
                      : body.includes("Erster Beitrag")
                        ? "Zweiter Beitrag"
                        : "Erster Beitrag",
                },
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 10 },
          }),
        );
      });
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
    ENTERPRISE_USER_RUNS: mock ? "3" : "1",
    ...(mock
      ? {
          LUKAS_LOCAL_BASE_URL:
            "http://127.0.0.1:" + mock.address().port + "/v1",
          LUKAS_LOCAL_API_KEY: "fixture",
        }
      : {}),
    NODE_ENV: "production",
  };
  if (port === 18115 && mock)
    Object.assign(env, {
      ENTERPRISE_SUPERVISION: "true",
      ENTERPRISE_ALLOWED_MODELS: "local:qwen,local:qa-review",
      ENTERPRISE_REVIEW_MODELS: "local:qa-review",
      ENTERPRISE_USER_RUNS: "18",
    });
  const client = new pg.Client({ connectionString: u.href });
  const instance = { db, client, env, origin: "http://127.0.0.1:" + port };
  servers.push(instance);
  await client.connect();
  if (servers.length === 2) {
    await client.query(
      "CREATE TABLE enterprise_workspace(singleton boolean primary key default true check(singleton),tenant text unique not null,expires timestamptz not null,revision int not null default 0)",
    );
    await client.query(
      "INSERT INTO enterprise_workspace(tenant,expires) VALUES($1,'infinity')",
      [tenant],
    );
    for (const version of ["001", "002", "003"])
      await client.query(
        readFileSync("services/enterprise/" + version + ".sql", "utf8"),
      );
    await client.query("UPDATE enterprise_policy SET version=12");
    await client.query(
      "INSERT INTO enterprise_users(id,name,role,token_hash,agents,expires_at) VALUES('owner','Geschäftsführung','owner',$1,ARRAY['knowledge'],'infinity')",
      [
        createHash("sha256")
          .update(env.ENTERPRISE_BOOTSTRAP_TOKEN)
          .digest("hex"),
      ],
    );
  }
  const provision = () =>
    spawnSync(process.execPath, ["services/enterprise/provision.mjs"], {
      env,
      stdio: "inherit",
    }).status;
  assert.equal(provision(), 0);
  if (servers.length === 2)
    check(
      "v3 upgrade preserves owner policy version",
      (
        await client.query(
          "SELECT FROM enterprise_users,enterprise_workspace WHERE id='owner' AND policy_version=12 AND enterprise_workspace.revision=5",
        )
      ).rowCount === 1,
    );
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
async function mobileFiles(page, client) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.name));
  page.on("dialog", async (d) => {
    if (d.type() !== "confirm") errors.push(d.message());
    await d.accept();
  });
  const file = page.locator("details").filter({
    has: page.locator("summary", { hasText: "Persönliche Dateien" }),
  });
  await file.locator("summary").click();
  const report = readFileSync("docs/pr38-verification.md", "utf8");
  await file.getByLabel("Dateipfad").fill("docs/pr38-verification.md");
  await file.getByLabel("Inhalt").fill(report);
  await file.getByLabel("Company Brain").check();
  await file.getByRole("button", { name: "Datei speichern" }).click();
  const saved = file.getByRole("button", {
    name: "docs/pr38-verification.md · v1",
  });
  await saved.waitFor();
  await saved.click();
  await page.waitForFunction(
    () => document.querySelector("#cockpit details textarea") !== null,
  );
  const del = file.getByRole("button", { name: "Löschen", exact: true });
  await del.waitFor();
  check(
    "mobile readback",
    (await file.getByLabel("Inhalt").inputValue()) === report,
  );
  check(
    "mobile agent grant",
    await file.getByLabel("Company Brain").isChecked(),
  );
  const download = page.waitForEvent("download");
  await file.getByRole("button", { name: "Herunterladen" }).click();
  check(
    "mobile download exact bytes",
    readFileSync(await (await download).path(), "utf8") === report,
  );
  await del.click();
  await saved.waitFor({ state: "detached" });
  check(
    "mobile file removal",
    !(await client.query("select from enterprise_files")).rowCount,
  );
  check("no file dialog errors", errors.length === 0);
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
  await page.waitForFunction(
    () =>
      !document.getElementById("workspace").hidden ||
      document.getElementById("loginError").textContent.length > 0,
  );
  assert.equal(await page.textContent("#loginError"), "");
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
  await page.waitForSelector(".hero-avatar .lukas-eye");
  check(
    "avatar stylesheet loaded " + width,
    await page.evaluate(() => {
      const eye = document.querySelector(".hero-avatar .lukas-eye");
      return (
        getComputedStyle(eye).fill === "rgb(212, 237, 138)" &&
        getComputedStyle(document.querySelector(".lukas-mouth-speaking"))
          .display === "none"
      );
    }),
  );
  if (width === 390) {
    await page.setViewportSize({ width: 320, height: 740 });
    check(
      "compact mobile layout",
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.setViewportSize({ width, height: 820 });
  }
  return page;
}
try {
  if (mock) await new Promise((r) => mock.listen(0, "127.0.0.1", r));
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
  check(
    "owner only system view",
    (await staff("system/status")).status === 403 &&
      !(await employee.isVisible("#maintenance")),
  );
  check(
    "owner only system actions",
    (await staff("system/change", { mode: "preview", action: "pause" }))
      .status === 403,
  );
  const sys = async () => (await owner("system/status")).data;
  check(
    "no fake backup or Teams status",
    (await sys()).backups.length === 0 && !(await sys()).configured.teams,
  );
  await page.locator("#maintenance > summary").click();
  await page.locator("#maintenance").getByText("Teams prüfen").click();
  await page
    .locator("#maintenance [role=status]")
    .filter({ hasText: "Konfiguration fehlt" })
    .waitFor();
  await page.setViewportSize({ width: 375, height: 810 });
  check(
    "mobile maintenance fits",
    await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
  );
  if (process.env.ENTERPRISE_CAPTURE)
    await page.locator("#maintenance").screenshot({
      path: process.env.ENTERPRISE_CAPTURE,
      style: ".nav{visibility:hidden!important}",
    });
  await page.setViewportSize({ width: 1280, height: 840 });
  const preview = async (x) =>
    (await owner("system/change", { mode: "preview", ...x })).data;
  const apply = (id) =>
    owner("system/change", { mode: "confirm", id, confirm: true });
  const pause = await preview({ action: "pause" }),
    obsolete = await preview({ action: "resume" });
  check("preview has no effect", !(await sys()).control.paused);
  check(
    "concurrent confirmation once",
    (await Promise.all([apply(pause.id), apply(pause.id)])).filter(
      (x) => x.status === 200,
    ).length === 1,
  );
  check("stale confirmation denied", (await apply(obsolete.id)).status === 409);
  check(
    "pause blocks new model requests",
    (
      await owner("run", { agent: "knowledge", query: "Hallo" })
    ).data.error.includes("pausiert"),
  );
  await apply((await preview({ action: "resume" })).id);
  check("reopened", !(await sys()).control.paused);
  check(
    "no commands",
    (await owner("system/change", { mode: "preview", action: "exec" }))
      .status === 400,
  );
  const digest = await preview({
    action: "budget",
    agent: "knowledge",
    tokens: 42,
  });
  await apply(digest.id);
  check("limit persisted", Number((await sys()).caps[0].tokens) === 42);
  await a.client.query(
    "INSERT INTO enterprise_runs(id,user_id,agent,channel,status) VALUES('probe','owner','knowledge','web','completed')",
  );
  await a.client.query(
    "INSERT INTO enterprise_steps(run_id,agent,operation,status,usage) VALUES('probe','knowledge','local:qwen','received',$1)",
    [{ rein: 35, raus: 7 }],
  );
  check(
    "limit blocks next call",
    (
      await owner("run", { agent: "knowledge", query: "Test" })
    ).data.error.includes("Monatsbudget"),
  );
  check(
    "24 hour accounting",
    (
      await owner("system/ask", { question: "Tokenverbrauch?" })
    ).data.answer.includes("42 gemessene"),
  );
  await a.client.query("DELETE FROM enterprise_runs WHERE id='probe'");
  await apply(
    (await preview({ action: "budget", agent: "knowledge", tokens: 0 })).id,
  );
  check(
    "no private file contents",
    !JSON.stringify(
      (await owner("system/access", { user: "owner", agent: "knowledge" }))
        .data,
    ).includes("secret"),
  );
  await page.locator("#maintenance > summary").click();
  check(
    "ungranted form denied",
    (await owner("forms", { id: randomUUID(), confirm: true })).status === 403,
  );
  check(
    "mail draft out of scope",
    (await staff("drafts", { confirm: true })).status === 403,
  );
  await mobileFiles(employee, a.client);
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
  process.env.DATABASE_URL = a.env.DATABASE_URL;
  const { executeSource } = await import("./sources.mjs");
  const search = async (call) =>
    (
      await executeSource({
        pool: a.client,
        user: (await call("state")).data.user,
        agent: "knowledge",
        tool: "search_knowledge",
        query: "Schema-Bytes",
      })
    ).records;
  const file = { path: "Berichte/PR38.md", content: doc.content, agents: [] };
  const created = (await staff("files", file)).data;
  check("private by default", created.id && (await search(staff)).length === 0);
  check(
    "file access denied to owner",
    (await owner("files", { read: true, id: created.id })).status === 404 &&
      (await owner("files", { ...file, ...created })).status === 400,
  );
  check(
    "file path traversal rejected",
    (await staff("files", { ...file, path: "../PR.md" })).status === 400,
  );
  const updated = (
    await staff("files", { ...file, ...created, agents: ["knowledge"] })
  ).data;
  check(
    "explicit memory grant",
    updated.revision === 2 &&
      (await search(staff)).some((r) => r.id === "file:" + created.id) &&
      (await search(owner)).length === 0,
  );
  const lookupUser = (await staff("state")).data.user;
  const localDocs = {
    pool: a.client,
    user: lookupUser,
    agent: "knowledge",
    tool: "search_knowledge",
    query: "Schema-Bytes",
  };
  check(
    "group cannot access a single-agent file",
    (await executeSource({ ...localDocs, group: ["knowledge", "analyst"] }))
      .records.length === 0,
  );
  const mcpSearch = {
    ...localDocs,
    agent: "mcp",
    tool: "search_mcp",
    user: { ...lookupUser, agents: ["knowledge", "mcp"] },
  };
  check(
    "MCP limited to document grants",
    (await executeSource(mcpSearch)).records.some(
      (x) => x.id === "file:" + created.id,
    ),
  );
  await assert.rejects(
    executeSource({ ...mcpSearch, user: { ...lookupUser, agents: ["mcp"] } }),
  );
  check(
    "lost update rejected",
    (await staff("files", { ...file, ...created })).status === 400,
  );
  check(
    "personal content intact",
    (await staff("files", { read: true, id: created.id })).data.content ===
      doc.content,
  );
  check(
    "file removal",
    (await staff("files", { ...updated, remove: true })).status === 200 &&
      (await search(staff)).length === 0,
  );
  const withheld = await owner("docs", { ...doc, agents: [] });
  check(
    "agent denied even with user grant",
    withheld.status === 201 &&
      (await search(staff)).length === 0 &&
      (await staff("export", withheld.data)).status === 200,
  );
  await owner("docs/delete", withheld.data);
  const requestId = randomUUID();
  const concurrent = await Promise.all(
    Array.from({ length: 64 }, () => staff("jobs", { ...task, requestId })),
  );
  const job = concurrent[0].data;
  check(
    "idempotent concurrent submissions",
    job.id && concurrent.every((r) => r.status === 202 && r.data.id === job.id),
  );
  check(
    "conflicting payload denied",
    (await staff("jobs", { ...task, requestId, priority: 3 })).status === 400,
  );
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
  const retry = (await staff("jobs", task)).data;
  const independent = (await owner("jobs", task)).data;
  check(
    "manual start denied across users",
    (await staff("control", { id: independent.id, action: "now" })).status ===
      409,
  );
  const expired = (await staff("jobs", task)).data;
  await a.client.query(
    "UPDATE enterprise_jobs SET attempts=CASE WHEN id=$1 THEN 4 ELSE 1 END,state='running',lease=now()-interval '30 seconds' WHERE id IN ($1,$2)",
    [expired.id, retry.id],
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
  check(
    "retry before dispatch",
    (await staff("state")).data.jobs.find((j) => j.id === retry.id)?.state ===
      "retry_at",
  );
  await owner("users/update", {
    id: uid,
    role: "employee",
    active: false,
    agents: [],
  });
  check(
    "other user's queue preserved",
    (await owner("state")).data.jobs.find((j) => j.id === independent.id)
      ?.state === "queued",
  );
  await owner("control", { id: independent.id, action: "cancel" });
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
  if (process.env.ENTERPRISE_TEST_BACKUP === "1") {
    const { mkdtempSync, rmSync, appendFileSync } = await import("node:fs");
    const dir = mkdtempSync("/tmp/lukas-test-");
    try {
      const env = {
        ...a.env,
        ENTERPRISE_BACKUP_KEY: randomBytes(32).toString("hex"),
        ENTERPRISE_BACKUP_DIR: dir,
      };
      const backup = (...args) =>
        spawnSync(
          process.execPath,
          ["services/enterprise/backup.mjs", ...args],
          { env, encoding: "utf8" },
        );
      const worker = () =>
        spawnSync(process.execPath, ["services/enterprise/backup-worker.mjs"], {
          env,
          encoding: "utf8",
        });
      const started = worker();
      check(
        "operator backup service active",
        started.status === 0 && (await sys()).control.backup_ready,
      );
      const plan = await preview({ action: "backup" });
      check(
        "no backup before confirmation",
        worker().status === 0 && !(await sys()).backups.length,
      );
      check("backup queued", (await apply(plan.id)).status === 200);
      check(
        "backup executed once",
        worker().status === 0 &&
          worker().status === 0 &&
          (await sys()).backups.length === 1,
      );
      const drill = await preview({
        action: "drill",
        snapshot: (await sys()).backups[0].id,
      });
      check(
        "approved drill",
        (await apply(drill.id)).status === 200 &&
          worker().status === 0 &&
          (await sys()).actions[0].task === "done",
      );
      const r = backup("create");
      assert.equal(r.status, 0, r.stderr);
      const id = r.stdout.trim();
      check(
        "encrypted backup saved",
        (await sys()).backups[0].id === id &&
          !readFileSync(dir + "/" + id + ".lukas").includes(
            a.env.ENTERPRISE_TENANT,
          ),
      );
      const d = backup("drill", id);
      assert.equal(d.status, 0, d.stderr);
      check(
        "separate restore verified",
        !!(await sys()).backups[0].restored_at,
      );
      appendFileSync(dir + "/" + id + ".lukas", "x");
      check("tampered archive refused", backup("verify", id).status !== 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const firstVersion = (await sys()).versions[0];
  await owner("agents", { ...profile, instruction: "Neue Version" });
  check(
    "profile rollback confirmed",
    (
      await apply(
        (
          await preview({
            action: "restoreProfile",
            agent: "knowledge",
            versionId: firstVersion.id,
          })
        ).id,
      )
    ).status === 200 &&
      (await owner("state")).data.profiles.find((p) => p.id === "knowledge")
        .instruction === "",
  );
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
    let done = false;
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
        "run provenance",
        state.citations.some(
          (c) =>
            c.run_id === current.run_id &&
            c.source.startsWith("doc:") &&
            c.revision === "1",
        ),
      );
      check(
        "grounded result",
        /127[.,]?360/.test(current.result) && /30[.,]?991/.test(current.result),
      );
      done = true;
      break;
    }
    assert.ok(done, "Live model timed out");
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
  if (process.env.ENTERPRISE_TEST_IMAP === "1") {
    // Only the ephemeral server created by test-mail.py is eligible.
    const { connectMailbox, account } = await import("./mailbox.mjs");
    const config = account("owner");
    assert.equal(config.host, "127.0.0.1");
    assert.equal(config.drafts, "Drafts");
    const { pollMailbox } = await import("./sources.mjs");
    const poll = () =>
      pollMailbox({
        workspace: async () => true,
        transaction: async (fn) => {
          await a.client.query("BEGIN");
          try {
            await fn(a.client);
            await a.client.query("COMMIT");
          } catch (e) {
            await a.client.query("ROLLBACK");
            throw e;
          }
        },
      });
    await connectMailbox(config, async (c) => c.mailboxCreate(config.drafts));
    await poll();
    const draft = {
      subject: doc.title,
      content: doc.content.slice(0, 3500),
      requestId: randomUUID(),
      confirm: true,
    };
    check(
      "explicit confirmation required",
      (await owner("drafts", { ...draft, confirm: false })).status === 400,
    );
    check(
      "draft denied for revoked session",
      (await staff("drafts", draft)).status === 401,
    );
    check(
      "draft header injection rejected",
      (await owner("drafts", { ...draft, subject: doc.title + "\r\nBcc:" }))
        .status === 400,
    );
    check(
      "draft saved over TLS",
      (await owner("drafts", draft)).status === 201,
    );
    check("draft replay denied", (await owner("drafts", draft)).status === 409);
    await connectMailbox(config, async (c) => {
      await c.mailboxOpen(config.drafts);
      const msg = await c.fetchOne("1", {
        flags: true,
        envelope: true,
        source: true,
      });
      check(
        "one recipient-free draft on server",
        c.mailbox.exists === 1 &&
          msg.flags.has("\\Draft") &&
          !msg.envelope?.to?.length &&
          msg.envelope.subject === doc.title,
      );
      await c.append("INBOX", msg.source);
    });
    const actual = await executeSource({
      pool: a.client,
      user: (await owner("state")).data.user,
      agent: "mail",
      tool: "search_mail",
      query: "pr38",
    });
    check(
      "actual inbox search",
      actual.records[0]?.subject === doc.title &&
        actual.records[0].body.includes(doc.content.slice(0, 30)),
    );
    check("no shared fallback", !account(uid));
    await poll();
    await poll();
    const mailJobs = (await owner("state")).data.jobs.filter(
      (j) => j.channel === "mail",
    );
    check(
      "one event per IMAP UID",
      mailJobs.length === 1 && mailJobs[0].query.includes(actual.records[0].id),
    );
    await owner("control", { id: mailJobs[0].id, action: "cancel" });
  }
  check(
    "mail probe cannot select arbitrary host",
    (await owner("system/probe", { target: "https://example.org" })).status ===
      400,
  );
  check(
    "MCP probe lists scoped tool",
    (await owner("system/probe", { target: "mcp" })).data.ok,
  );
  if (mock) {
    const explanation = await owner("system/ask", {
      question: "Warum Teams?",
      local: true,
    });
    check(
      "read-only maintenance model",
      explanation.data.model === "local:qwen" &&
        JSON.stringify(seen.at(-1)).includes("Betriebsleitfaden") &&
        !JSON.stringify(seen.at(-1)).includes(a.env.ENTERPRISE_BOOTSTRAP_TOKEN),
    );
    check(
      "only status tool",
      seen.at(-1).tools.length === 1 &&
        seen.at(-1).tools[0].function.name === "read_status",
    );
  }
  const trial = (
    await owner("users", {
      name: "Short test",
      agents: ["knowledge", "analyst"],
      role: "employee",
      trial: true,
    })
  ).data;
  const trialInfo = async () =>
    (
      await a.client.query(
        "select activated_at,expires_at,expires_at-activated_at=interval '48 hours' as correct from enterprise_users where id=$1",
        [trial.id],
      )
    ).rows[0];
  check("trial clock pending", !(await trialInfo()).activated_at);
  const firstLogins = await Promise.all(
    [1, 2].map(() => request(a, "activate", { code: trial.token })),
  );
  const initial = await trialInfo();
  check(
    "trial concurrent first login",
    firstLogins.every((x) => x.status === 200) && initial.correct,
  );
  const trialApi = (p, b) => request(a, p, b, firstLogins[0].cookie);
  await request(a, "activate", { code: trial.token });
  check(
    "trial deadline not renewed",
    +initial.expires_at === +(await trialInfo()).expires_at,
  );
  check(
    "ungranted group member denied",
    (
      await trialApi("group", {
        members: ["knowledge", "writer"],
        query: "test",
      })
    ).status === 403,
  );
  if (mock) {
    const group = await trialApi("group", {
      members: ["knowledge", "analyst"],
      query: "Teamprobe",
    });
    check(
      "group responses",
      group.data.replies?.length === 2 &&
        group.data.replies[1].answer.includes("Zweiter Beitrag"),
    );
    check(
      "ordered group handoff",
      JSON.stringify(seen.at(-1)).includes("Erster Beitrag"),
    );
    check(
      "private history separate",
      (await trialApi("state")).data.history.length === 0,
    );
  }
  await a.client.query(
    "update enterprise_users set expires_at=now()-interval '1 second' where id=$1",
    [trial.id],
  );
  check(
    "expired trial rejects session and code",
    (await trialApi("state")).status === 401 &&
      (await request(a, "activate", { code: trial.token })).status === 401,
  );
  const { chooseModel } = await import("./dist/enterprise-runtime.mjs");
  const available = [
    "openai:gpt-6-luna",
    "openai:gpt-6.1-terra",
    "openai:gpt-6.2-sol",
  ];
  check(
    "three allowed tiers",
    ["Hallo", "Fasse das zusammen", "Vergleiche Risiken"].every(
      (q, i) =>
        chooseModel(available, "knowledge", q, "fast", "other") ===
        available[i],
    ),
  );
  check(
    "local priority",
    chooseModel(
      ["local:qwen", ...available],
      "writer",
      "Analyse",
      "reasoning",
      "other",
    ) === "local:qwen",
  );
  await b.client.query("update enterprise_workspace set expires=now()");
  check(
    "workspace expiration",
    (await request(b, "activate", { code: b.env.ENTERPRISE_BOOTSTRAP_TOKEN }))
      .status === 403,
  );
  if (mock) {
    const v = await create(18115);
    const { cookie: token } = await request(v, "activate", {
      code: v.env.ENTERPRISE_BOOTSTRAP_TOKEN,
    });
    assert(token);
    const api = (path, body) => request(v, path, body, token);
    const waitJob = async (id) => {
      for (let i = 0; i < 130; i++) {
        const j = (await api("state")).data.jobs.find((r) => r.id === id);
        if (!["queued", "running"].includes(j.state)) return j;
        await delay(120);
      }
      throw Error("worker timed out");
    };
    const enqueue = async (p) => {
      const r = await api("jobs", {
        agent: "knowledge",
        query: "Vergleich QA",
        ...p,
      });
      assert.equal(r.status, 202);
      return waitJob(r.data.id);
    };
    const success = await enqueue({});
    check(
      "independent reviewed job",
      success.state === "completed" &&
        success.result === "Erster Beitrag" &&
        seen.at(-1).model === "qa-review" &&
        !seen.at(-1).tools,
    );
    const rejected = await enqueue({ query: "Vergleich QA-Reject" });
    check(
      "negative review suppresses content",
      rejected.state === "blocked" &&
        !rejected.result.includes("Erster Beitrag"),
    );
    const missing = await enqueue({ criterion: "source" });
    check(
      "missing source suppresses content",
      missing.state === "blocked" && !missing.result.includes("Erster Beitrag"),
    );
    const fail = await enqueue({ query: "Vergleich QA-Invalid" });
    check(
      "invalid grade cannot pass",
      fail.state === "uncertain" && !fail.result,
    );
    const summary = (await api("system/status")).data.reviews;
    check(
      "review dashboard reports valid decisions",
      summary.enabled &&
        summary.accepted === 1 &&
        summary.rejected === 1 &&
        summary.uncertain === 1,
    );
    const count = seen.length;
    const db = v.client;
    await db.query(
      "UPDATE enterprise_jobs SET state='running',result=null,lease=now()-interval '2 minutes' WHERE id IN ($1,$2)",
      [success.id, fail.id],
    );
    await db.query("SELECT pg_notify('lukas_jobs','wake')");
    const resumed = await waitJob(success.id);
    const unknown = await waitJob(fail.id);
    check(
      "resumes verified checkpoint without replay",
      resumed.state === "completed" &&
        resumed.result === success.result &&
        seen.length === count,
    );
    check("uncertain review not repeated", unknown.state === "uncertain");
    check(
      "reviewers are metered",
      (
        await db.query(
          "SELECT count(*)::int AS n FROM enterprise_steps WHERE operation='local:qa-review' AND usage IS NOT NULL",
        )
      ).rows[0].n === 3,
    );
  }
  console.log("Passed", passed);
} finally {
  mock?.close();
  await browser?.close();
  for (const { proc, client, db } of servers) {
    proc?.kill();
    await client.end();
    if (/^it[a-f0-9]{32}_test$/.test(db))
      await admin.query("DROP DATABASE " + db + " WITH (FORCE)");
  }
  await admin.end();
}
