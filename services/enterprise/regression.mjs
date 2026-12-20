// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Integration fixture. Only a disposable, loopback Postgres database is permitted.
import "./review-evidence.test.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import pg from "pg";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { parseSkill } from "./workspace.mjs";
const url = process.env.DATABASE_URL;
assert.equal(new URL(url).hostname, "127.0.0.1");
for (const script of ["smoke.mjs", "acceptance.mjs"]) {
  const attempt = spawnSync(process.execPath, ["services/enterprise/" + script], {
    env: { PATH: process.env.PATH, ENTERPRISE_MODEL_CHECK: "legacy-marker" },
    encoding: "utf8", timeout: 10000,
  });
  assert.equal(attempt.status, 1);
  assert.match(attempt.stderr, /require[s]? --allow-paid/);
}
assert.doesNotMatch(
  readFileSync(new URL("./Dockerfile", import.meta.url), "utf8"),
  /--allow-paid|smoke\.mjs|acceptance\.mjs/,
);
const pool = new pg.Pool({ connectionString: url });
const q = (sql, args) => pool.query(sql, args);
const ns = "qa_" + crypto.randomBytes(6).toString("hex");
const db = new URL(url);
db.searchParams.set("options", "-c search_path=" + ns + ",public");
const uid = () => crypto.randomBytes(32).toString("hex");
const secret = uid().slice(0, 32),
  owner = uid(),
  trialKey = uid();
let child;
const payloads = [];
const provider = http.createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  const p = JSON.parse(raw);
  payloads.push(p);
  const isReview = raw.includes("Prüfe die tatsächliche Zielerfüllung");
  const useTool =
    !isReview &&
    (raw.includes("lookup_fixture") ||
      (raw.includes("Dokument Polarlicht") && !raw.includes("Texter:"))) &&
    !raw.includes("function_call_output");
  const adaptive = raw.includes("mehrstufig_fixture");
  const step = p.input.filter(item => item.type === "function_call_output").length;
  const queries = ["fehlend", "polarlicht", "polarlicht"];
  const output = adaptive ? (step < queries.length && p.tools?.length ? [{
    type: "function_call", name: p.tools[0].name,
    arguments: JSON.stringify({query: queries[step]}), call_id: "step" + step,
  }] : [{ type: "message", role: "assistant", content: [
    { type: "output_text", text: "fixture-result", annotations: [] },
  ] }]) : useTool
    ? [
        {
          type: "function_call",
          name: p.tools[0].name,
          arguments: JSON.stringify(p.input.findLast(item => item.role === "user")).includes("ambiguous_lookup_fixture")
            ? '{"query":"first","query":"polarlicht"}'
            : '{"query":"polarlicht"}',
          call_id: "fixture",
        },
      ]
    : [
        {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: isReview
                ? JSON.stringify({
                    pass: true,
                    reason: "ok",
                    routine: ["scope", "sources"],
                  })
                : raw.match(/Bestellnummer ist (\d+)/)?.[1] ||
                  raw.match(/Texter: (\d+)/)?.[1] ||
                  (raw.includes("laut Systemstatus")
                    ? "PostgreSQL verbunden"
                    : "fixture-" + payloads.length),
              annotations: [],
            },
          ],
        },
      ];
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: "test",
      object: "response",
      model: p.model,
      status: "completed",
      output,
      usage: { input_tokens: 15, output_tokens: 8, total_tokens: 23 },
    }),
  );
});
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:18087";
async function request(path, data, key = owner, status = 200) {
  const res = await fetch(base + path, {
    method: data ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + key,
      "content-type": "application/json",
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  const j = await res.json();
  assert.equal(res.status, status, path + " " + (j.error || ""));
  return j;
}
const post = (path, p, key, status) => request("/api/" + path, p, key, status);
const state = (k) => request("/api/state", null, k);
const sha = (text) =>
  "v0=" + crypto.createHmac("sha256", secret).update(text).digest("hex");
async function slack(
  team = "T123456",
  user = "U123456",
  text = "help",
  bad = false,
) {
  const ts = String(Math.floor(Date.now() / 1000));
  const body = new URLSearchParams({
    team_id: team,
    user_id: user,
    api_app_id: "A123456",
    command: "/lukas",
    text,
  }).toString();
  return fetch(base + "/slack/commands", {
    method: "POST",
    headers: {
      "x-slack-request-timestamp": ts,
      "x-slack-signature": bad ? "bad" : sha("v0:" + ts + ":" + body),
    },
    body,
  });
}
try {
  assert.equal(
    (await q("SELECT to_regclass('enterprise_users') AS existing")).rows[0]
      .existing,
    null,
    "Use a clean fixture database",
  );
  await q("CREATE SCHEMA " + ns);
  // Apply the same consumption schema as db:deploy, confined to this fixture.
  const migrations = ["0007_heavy_hulk", "0013_tricky_brother_voodoo"].map(
    name => readFileSync(new URL("../../lib/db/migrations/" + name + ".sql", import.meta.url), "utf8"),
  );
  await q(`BEGIN; SET LOCAL search_path TO ${ns}; ${migrations.join("\n")} COMMIT;`);
  child = spawn(
    process.execPath,
    [
      "--import",
      "./services/enterprise/provider-fixture.mjs",
      "services/enterprise/supervisor.mjs",
    ],
    {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        PATH: process.env.PATH,
        PORT: "18087",
        RAILWAY_DEPLOYMENT_ID: ns,
        ENTERPRISE_MODEL_CHECK: "legacy-marker",
        ENTERPRISE_BIND_HOST: "127.0.0.1",
        DATABASE_URL: db.href,
        ENTERPRISE_ISOLATED_DB: "true",
        ENTERPRISE_MAX_MODEL_ROUNDS: "5",
        ENTERPRISE_BOOTSTRAP_TOKEN: owner,
        ENTERPRISE_TRIAL_SHA256: crypto
          .createHash("sha256")
          .update(trialKey)
          .digest("hex"),
        ENTERPRISE_PLUGIN_KEY: uid(),
        ENTERPRISE_ALLOWED_MODELS:
          "openai:gpt-6-luna,openai:gpt-6.1-terra,openai:gpt-6.2-sol",
        AI_INTEGRATIONS_OPENAI_API_KEY: "fixture",
        AI_INTEGRATIONS_OPENAI_BASE_URL:
          "http://127.0.0.1:" + provider.address().port + "/v1",
      },
    },
  );
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw Error("Server failed");
    try {
      if ((await fetch(base + "/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal((await fetch(base + "/health")).status, 200);
  assert.equal(payloads.length, 0, "Startup contacted the configured model endpoint");
  assert.equal((await q(
    `SELECT 1 FROM ${ns}.enterprise_releases WHERE revision=$1`,
    ["offline-v1:" + ns],
  )).rowCount, 1);
  console.log("PASS isolated startup without configured model calls");
  if (process.env.ENTERPRISE_BROWSER_TEST === "1") {
    const { chromium } = await import("playwright");
    const description = "Review\n<em>literal text</em> " + "X".repeat(3920) + " final terms";
    const proposal = (await q(
      `INSERT INTO ${ns}.enterprise_actions(user_id,agent,kind,payload)
       VALUES ('owner','project','clickup_task',$1) RETURNING id`,
      [JSON.stringify({name:"Approval fixture",list_id:"111",description,due_date:"2027-01-19"})],
    )).rows[0];
    const checkPreview = async (page, buttonLabel) => {
      await page.click('[data-jump="ops"]');
      const item = page.locator("#actions .entry").filter({hasText:"Approval fixture"});
      await item.waitFor();
      assert.equal(await item.locator("em").count(),0);
      assert.ok((await item.textContent()).includes(description),"The entire description must be visible before approval");
      assert.match(await item.textContent(), /111.*2027-01-19/s);
      assert.equal(await item.getByRole("button",{name:buttonLabel}).count(),1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH});
    try {
      for (const width of [390, 1440]) {
        const page = await browser.newPage({ locale: "de-DE", viewport: { width, height: 844 } });
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.name));
        await page.route("**/*", route => new URL(route.request().url()).origin === base
          ? route.continue() : route.abort());
        await page.goto(base);
        await page.fill("#key", owner);
        await page.click("#signin");
        await page.waitForSelector("#workspace");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await checkPreview(page,"Freigeben und ausführen");
        await page.click('[data-jump="brain"]');
        const file = (name, body) => ({ name, mimeType: "text/plain", buffer: Buffer.from(body) });
        const first = file("brief.md", "Geprüfte Notiz.");
        await page.setInputFiles("#docfile", [first, file("empty.txt", " ")]);
        await page.click("#importDocs");
        await page.locator("#notice").filter({hasText: "Keine Dokumente importiert"}).waitFor();
        assert.equal((await state()).docs.length, 0);
        await page.setInputFiles("#docfile", [first, file("team.txt", "Zweite Notiz.")]);
        await page.check('#docRoles input[value="admin"]');
        await page.click("#importDocs");
        await page.locator("#documents .entry").nth(1).waitFor();
        assert.equal((await state()).docs.length, 2);
        assert.equal(await page.locator("#docRoles input:checked").count(), 0);
        await page.setInputFiles("#docfile", file("brief.md", "Aktualisierte Notiz."));
        page.once("dialog", dialog => dialog.dismiss());
        await page.click("#importDocs");
        await page.waitForFunction(() => !document.querySelector("#importDocs").disabled);
        assert.equal((await state()).docs.find(d => d.title === "brief.md").revision, 1);
        page.once("dialog", dialog => dialog.accept());
        await page.click("#importDocs");
        await page.locator("#notice").filter({hasText: "Dokument importiert."}).waitFor();
        assert.equal((await state()).docs.find(d => d.title === "brief.md").revision, 2);
        for (const name of ["brief.md", "team.txt"]) {
          const doc = page.locator("#documents .entry").filter({hasText: name});
          page.once("dialog", dialog => dialog.accept());
          await doc.getByRole("button", {name: "Entfernen"}).click();
          await doc.waitFor({state: "detached"});
        }
        assert.equal((await state()).docs.length, 0);
        await page.click('[data-jump="skills"]');
        await page.click("#installer summary");
        await page.fill("#skillName", "Quellenprüfung");
        await page.fill("#skillText", "Quellen einzeln prüfen.");
        await page.selectOption("#skillAgent", "writer");
        await page.click("#install");
        const installed = page.locator("#installed .entry");
        await installed.getByRole("button", {name: "Aktivieren", exact: true}).click();
        await installed.getByText("Aktiv", {exact: true}).waitFor();
        await installed.getByText("Version 1 bearbeiten").click();
        await installed.locator("textarea").fill("Auch das Datum prüfen.");
        page.once("dialog", dialog => dialog.accept());
        await installed.getByText("Neue Version speichern").click();
        await installed.getByText("Version 2 bearbeiten").click();
        assert.equal((await state()).skills[0].active, false);
        page.once("dialog", dialog => dialog.accept());
        await installed.getByText("Vorige Version wiederherstellen").click();
        await installed.getByText("Version 3 bearbeiten").click();
        assert.equal(await installed.locator("textarea").inputValue(), "Quellen einzeln prüfen.");
        assert.equal((await state()).skills[0].active, false);
        page.once("dialog", dialog => dialog.accept());
        await installed.getByRole("button", {name: "Entfernen"}).click();
        await installed.waitFor({state: "detached"});
        assert.equal((await state()).skills.length, 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        console.log("PASS document import, cleanup, skill activation, revision and rollback", width);
        await page.click("#themeToggle");
        await page.click("#logout");
        await page.waitForSelector("#signin");
        assert.ok(await page.evaluate(() => document.querySelector("#key").value === ""));
        assert.deepEqual(errors, []);
        await page.close();
        console.log("PASS Chromium", width);
        const english = await browser.newPage({ locale: "en-US", viewport: { width, height: 844 } });
        english.setDefaultTimeout(5000);
        english.on("pageerror", error => errors.push(error.name));
        await english.route("**/*", route => new URL(route.request().url()).origin === base
          ? route.continue() : route.abort());
        await english.goto(base);
        assert.equal(await english.locator("html").getAttribute("lang"), "en");
        assert.equal(await english.innerText("#signin"), "Sign in");
        assert.equal(await english.getAttribute("#language", "aria-label"), "Language");
        await english.fill("#key", uid());
        await english.click("#signin");
        await english.locator("#loginError").filter({hasText: "invalid or expired"}).waitFor();
        await english.fill("#key", owner);
        await english.click("#signin");
        await english.waitForSelector("#workspace");
        await checkPreview(english,"Approve and run");
        assert.match(await english.innerText("#identity"), /owner/i);
        assert.match(await english.innerText("#agentCards"), /Analysis & strategy/);
        assert.match(await english.innerText("#usageLimits"), /40 tasks per day.*10 per person/);
        await english.click("#teamNav");
        assert.match(await english.innerText("#accountCapacity"), /Accounts in use/);
        assert.equal(await english.locator("#personRole").inputValue(), "employee");
        assert.ok(await english.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        english.once("dialog", dialog => dialog.dismiss());
        await english.selectOption("#language", "de");
        assert.equal(await english.inputValue("#language"), "auto");
        english.once("dialog", dialog => dialog.accept());
        await Promise.all([english.waitForEvent("load"), english.selectOption("#language", "de")]);
        await english.waitForSelector("html[lang=de]");
        assert.equal(await english.innerText("#signin"), "Anmelden");
        assert.equal(await english.inputValue("#key"), "");
        assert.equal(await english.evaluate(() => localStorage.getItem("enterpriseLanguage")), "de");
        assert.equal(await english.evaluate(value => JSON.stringify([localStorage, sessionStorage]).includes(value), owner), false);
        assert.deepEqual(errors, []);
        await english.close();
        console.log("PASS English login, roles, team, limits and language switch", width);
      }
    } finally {
      await browser.close();
      await q(`DELETE FROM ${ns}.enterprise_actions WHERE id=$1`,[proposal.id]);
    }
  }
  const start = await state();
  assert.equal(start.user.role, "owner");
  assert.equal(start.agents.length, 7);
  const demo = start.users.find((x) => x.trial_48h);
  assert.equal(demo.role, "employee");
  assert.equal(demo.activated_at, null);
  await post("history/clear", {}, trialKey, 401);
  await request("/api/state", null, uid(), 401);
  assert.equal(
    (await state()).users.find((x) => x.trial_48h).activated_at,
    null,
  );
  const logins = await Promise.all(
    Array.from({ length: 6 }, () => state(trialKey)),
  );
  assert.equal(new Set(logins.map((x) => x.user.expiresAt)).size, 1);
  const guest = logins[0].user;
  assert.equal(
    Date.parse(guest.expiresAt) - Date.parse(guest.activatedAt),
    48 * 3600000,
  );
  assert.equal((await state(trialKey)).user.expiresAt, guest.expiresAt);
  assert.equal(logins[0].users.length, 0);
  await post("users", {}, trialKey, 403);
  await q(
    "UPDATE " +
      ns +
      ".enterprise_users SET activated_at=now()-interval '49 hours',expires_at=now()-interval '1 hour' WHERE id=$1",
    [demo.id],
  );
  await request("/api/state", null, trialKey, 401);
  await post("run", { agent: "writer", query: "Test" }, trialKey, 401);
  const guest2 = await post(
    "users",
    { name: "48h", role: "employee", agents: ["writer"], trial48h: true },
    owner,
    201,
  );
  assert.equal((await state(guest2.token)).user.trial, true);
  // Admins manage employee accounts, but only within their own rights.
  const adminUser = await post("users", { name: "QA Admin", role: "admin", agents: ["knowledge", "writer"] }, owner, 201);
  const adminState = await state(adminUser.token);
  assert.ok(adminState.users.some((u) => u.id === "owner"), "Admin sieht das Team");
  assert.deepEqual(adminState.catalog.map((a) => a.id).sort(), ["knowledge", "writer"], "Admin vergibt nur eigene Agenten");
  const staff = await post("users", { name: "QA Mitarbeiter", role: "employee", agents: ["writer"] }, adminUser.token, 201);
  await post("users", { name: "QA zweiter Admin", role: "admin", agents: ["writer"] }, adminUser.token, 403);
  await post("users", { name: "QA fremdes Recht", role: "employee", agents: ["analyst"] }, adminUser.token, 403);
  await post("users", { name: "QA durch Mitarbeiter", role: "employee", agents: ["writer"] }, staff.token, 403);
  await post("users/update", { id: staff.id, role: "employee", active: true, agents: ["writer", "knowledge"], slackId: "" }, adminUser.token, 200);
  await post("users/update", { id: staff.id, role: "admin", active: true, agents: ["writer"], slackId: "" }, adminUser.token, 403);
  await post("users/update", { id: staff.id, role: "employee", active: true, agents: ["writer", "knowledge", "analyst"], slackId: "" }, adminUser.token, 403);
  await post("users/update", { id: "owner", role: "owner", active: true, agents: [], slackId: "" }, adminUser.token, 403);
  await post("users/update", { id: adminUser.id, role: "admin", active: true, agents: ["knowledge", "writer", "analyst"], slackId: "" }, adminUser.token, 403);
  await post("users/update", { id: staff.id, role: "employee", active: false, agents: ["writer"], slackId: "" }, adminUser.token, 200);
  await request("/api/state", null, staff.token, 401);
  await post("users/update", { id: adminUser.id, role: "admin", active: false, agents: ["knowledge", "writer"], slackId: "" }, owner, 200);
  console.log("PASS admin manages employee accounts within own grants; no escalation to admin or owner");
  console.log(
    "PASS pending trial, concurrent first login, fixed 48h, no renewal, expiration and role boundaries",
  );
  const answerModel = async (query) =>
    (await post("run", { agent: "writer", query }, guest2.token)).model;
  assert.equal(await answerModel("Hallo!"), "gpt-6-luna");
  assert.equal(
    await answerModel("Fasse die Besprechung zusammen."),
    "gpt-6.1-terra",
  );
  assert.equal(
    await answerModel("Vergleiche die Risiken beider Strategien kurz."),
    "gpt-6.2-sol",
  );
  assert.equal(await answerModel("Weiter"), "gpt-6.2-sol");
  assert.equal(await answerModel("Was ist der Break-even?"), "gpt-6.2-sol");
  await post(
    "model",
    { agent: "writer", model: "openai:gpt-6-luna" },
    guest2.token,
  );
  assert.equal(await answerModel("Analysiere die Risiken."), "gpt-6-luna");
  await post("model", { agent: "writer", model: "auto" }, guest2.token);
  assert.equal(await answerModel("Analysiere die Risiken."), "gpt-6.2-sol");
  await post(
    "model",
    { agent: "writer", model: "openai:gpt-6.3-astra" },
    guest2.token,
    403,
  );
  await post("history/clear", {}, guest2.token);
  console.log(
    "PASS automatic difficulty routing, continuation, manual override and allowlist",
  );
  const manifest = await (await fetch(base + "/slack-manifest.yaml")).text();
  assert.match(manifest, /demo-production.up.railway.app\/slack\/commands/);
  const agents = ["knowledge", "analyst", "writer"],
    member = await post(
      "users",
      { name: "fixture", role: "employee", agents },
      owner,
      201,
    );
  const key = member.token;
  await post(
    "providers",
    {
      action: "approve",
      provider: "anthropic",
      model: "anthropic:claude-example",
    },
    key,
    403,
  );
  await post(
    "providers",
    {
      action: "tier",
      provider: "included",
      tier: "basic",
      model: "openai:gpt-6.2-sol",
    },
    key,
    403,
  );
  await post(
    "providers",
    { action: "connect", provider: "google", secret: "" },
    key,
    422,
  );
  await post(
    "providers",
    {
      action: "tier",
      provider: "included",
      tier: "basic",
      model: "openai:gpt-7",
    },
    owner,
    422,
  );
  await post(
    "providers",
    {
      action: "tier",
      provider: "included",
      tier: "basic",
      model: "openai:gpt-6.2-sol",
    },
    owner,
  );
  assert.equal(
    (await request("/api/state", null, owner)).modelCatalog.tiers.basic,
    "openai:gpt-6.2-sol",
  );
  await post(
    "providers",
    { action: "tier", provider: "included", tier: "basic", model: "" },
    owner,
  );
  console.log("PASS model tier approval, rejection and missing keys");
  await post("restart", { preview: true }, key, 403);
  await post(
    "flows",
    { action: "save", name: "Plan", members: ["writer", "mail"] },
    key,
    422,
  );
  await post(
    "flows",
    { action: "save", name: "Plan", members: ["writer", "writer"] },
    key,
    422,
  );
  await post(
    "flows",
    { action: "save", name: "Plan", members: ["writer", "analyst"] },
    key,
  );
  await post(
    "flows",
    { action: "run", name: "Plan", query: "demo" },
    owner,
    404,
  );
  assert.equal((await request("/api/operations", null, key)).flows.length, 1);
  await post("flows", { action: "delete", name: "Plan" }, key);
  await post("teams/messages", {}, owner, 503);
  console.log(
    "PASS workflow grants, account isolation, Teams disabled and restart protection",
  );

  assert.deepEqual((await state(key)).users, []);
  const update = (patch = {}) =>
    post("users/update", {
      role: "employee",
      id: member.id,
      active: true,
      agents,
      slackId: "U123456",
      ...patch,
    });
  await post(
    "plugin",
    {
      action: "connect",
      kind: "slack",
      secret,
      team: "T123456",
      app: "A123456",
    },
    key,
    403,
  );
  await post("plugin", {
    action: "connect",
    kind: "slack",
    secret,
    team: "T123456",
    app: "A123456",
  });
  await update();
  assert.equal((await slack(undefined, undefined, "help", true)).status, 401);
  assert.equal((await slack("T000000")).status, 403);
  assert.match((await (await slack()).json()).text, /knowledge/);
  assert.equal((await (await slack()).json()).response_type, "ephemeral");
  assert.ok((await state()).plugins.slack.verified);
  assert.match(
    (
      await (
        await slack(undefined, undefined, "gruppe mail,analyst Test")
      ).json()
    ).text,
    /verweigert/,
  );
  assert.ok(!JSON.stringify(await state(key)).includes(secret));
  assert.ok(
    !(
      await q("SELECT secret FROM " + ns + ".enterprise_plugins")
    ).rows[0].secret.includes(secret),
  );
  console.log(
    "PASS Slack manifest, signature, workspace, user scope, group denial, encrypted storage",
  );
  const batch = documents => ({ documents });
  const employeeId = (await state(key)).user.id;
  const item = {title: "Notiz", source: "a-qa", expected: null, content: "x".repeat(1799) + "📌", roles: [], userIds: [employeeId]};
  const partner = {...item, source: "b-qa", userIds: []};
  await post("docs/batch", batch([item]), key, 403);
  await post("docs/batch", batch([item, item]), owner, 400);
  const imports = async () => (await q("SELECT count(*)::int AS n FROM " + ns +
    ".enterprise_events WHERE event='document_imported'")).rows[0].n;
  const initial = await imports();
  const saved = await post("docs/batch", batch([partner, item]), owner, 201);
  assert.equal(await imports(), initial + 2);
  assert.deepEqual((await state(key)).docs.map(d => d.id), [saved.ids[1]]);
  const updateA = {...item, expected: {id: saved.ids[1], revision: 1}};
  const updateB = {...partner, expected: {id: saved.ids[0], revision: 1}};
  await post("docs/batch", batch([item]), owner, 409);
  for (const invalid of [{userIds: ["unknown"]}, {content: " "}, {content: "\0"}, {userIds: "invalid"}]) {
    await post("docs/batch", batch([{...updateA, userIds: [], content: "changed"}, {...updateB, ...invalid}]), owner, 400);
    assert.deepEqual((await state(key)).docs.map(d => d.id), [saved.ids[1]]);
    assert.equal(await imports(), initial + 2);
  }
  const chunks = await q("SELECT body FROM " + ns + ".enterprise_chunks WHERE doc_id=$1 ORDER BY id", [saved.ids[1]]);
  assert.equal(chunks.rows[0].body, item.content);
  assert.ok(chunks.rows.every(r => !r.body.includes("�")));
  const race = await Promise.all([[updateA, updateB], [updateB, updateA]].map(documents =>
    fetch(base + "/api/docs/batch", {method:"POST",
      headers:{authorization:"Bearer " + owner, "content-type":"application/json"},
      body:JSON.stringify(batch(documents))}).then(r => r.status)));
  assert.deepEqual(race.sort(), [201, 409]);
  assert.equal(await imports(), initial + 4);
  await post("docs/delete", {id: saved.ids[1], revision: 1}, owner, 409);
  assert.equal((await state(key)).docs[0].revision, 2);
  for (const id of saved.ids) await post("docs/delete", {id, revision: 2});
  await post("docs/batch", batch([updateA]), owner, 409);
  assert.equal((await state(key)).docs.length, 0);
  console.log("PASS atomic imports, recipient isolation, audit rollback and Unicode boundaries");
  const doc = await post(
    "docs",
    {
      title: "Polarlicht",
      source: "fixture",
      content: "polarlicht private fixture",
      roles: [],
    },
    owner,
    201,
  );
  assert.equal((await state(key)).docs.length, 0);
  await q("INSERT INTO " + ns + ".enterprise_chunks(doc_id,body) SELECT $1,'irrelevant' FROM generate_series(1,501)", [doc.id]);
  const beforeSearch = payloads.length;
  const adaptive = await post("run", { agent: "knowledge", query: "mehrstufig_fixture" });
  assert.ok(JSON.stringify(payloads.slice(beforeSearch)).includes("polarlicht private fixture"), "older authorised hit");
  assert.equal(adaptive.rounds, 4);
  assert.equal(adaptive.toolCalls, 2);
  assert.ok(JSON.stringify(payloads.at(-1)).includes("Identische Suche"));
  console.log("PASS adaptive search, duplicate suppression and final answer");
  await post("run", { agent: "knowledge", query: "lookup_fixture" });
  await post("run", { agent: "writer", query: "separate" });
  const beforeEmployee = payloads.length;
  await post("run", { agent: "knowledge", query: "employee-only lookup_fixture" }, key);
  assert.ok(!JSON.stringify(payloads.slice(beforeEmployee)).includes("polarlicht private fixture"));
  console.log("PASS older authorised hit and employee exclusion");
  const n = (await state()).history.length;
  await post(
    "docs",
    { title: "new", source: "new", content: "unrelated", roles: [] },
    owner,
    201,
  );
  assert.equal((await state()).history.length, n);
  await post("docs/delete", { id: doc.id });
  assert.deepEqual(
    (await state()).history.map((t) => t.agent),
    ["writer", "writer"],
  );
  assert.equal((await state(key)).history.length, 2);
  await post("run", { members: ["knowledge", "mail"], query: "no" }, key, 422);
  await post("run", { members: ["writer", "writer"], query: "no" }, key, 422);
  const r = await post(
    "run",
    { members: ["knowledge", "analyst"], query: "joint" },
    key,
  );
  assert.deepEqual(
    r.replies.map((t) => t.model),
    ["gpt-6-luna", "gpt-6.1-terra"],
  );
  assert.ok(JSON.stringify(payloads.at(-1)).includes(r.replies[0].answer));
  assert.ok(!JSON.stringify(payloads.at(-1)).includes("employee-only"));
  await update({ agents: ["knowledge", "writer"] });
  assert.equal((await state(key)).history.length, 2);
  assert.equal((await state()).history.length, 2);
  console.log(
    "PASS targeted document cleanup, isolated group, handover, revocation and model selection",
  );
  assert.throws(() => parseSkill("sk-" + "X".repeat(32), "Test"), /credentials/);
  const raw = "---\nname: Prüfung\n---\nPrüfe Kennzahl XKQ.";
  assert.equal(parseSkill(raw).name, "Prüfung");
  await post("skill", { action: "install", raw, agent: "writer" }, key);
  const skill = (await state(key)).skills[0];
  assert.equal(skill.active, false);
  await post("skill", { action: "enable", id: skill.id }, key);
  await post("model", { agent: "writer", model: "openai:gpt-6.1-terra" }, key);
  await post("run", { agent: "writer", query: "neuer text" }, key);
  assert.equal(payloads.at(-1).model, "gpt-6.1-terra");
  assert.match(JSON.stringify(payloads.at(-1)), /XKQ/);
  assert.equal((await state()).skills.length, 0);
  const revision = { action: "revise", id: skill.id, revision: skill.revision, raw: "Prüfe die Quellen." };
  await post("skill", revision, owner, 400);
  await post("skill", revision, key);
  await post("skill", revision, key, 400);
  const updated = (await state(key)).skills[0];
  await post("skill", { action: "enable", id: skill.id, revision: 1 }, key, 400);
  assert.equal(updated.active, false);
  assert.equal(updated.revision, 2);
  assert.equal(updated.instructions, revision.raw);
  const rollback = { action: "rollback", id: skill.id, revision: updated.revision };
  await post("skill", rollback, owner, 400);
  await post("skill", rollback, key);
  await post("skill", rollback, key, 400);
  const restored = (await state(key)).skills[0];
  assert.equal(restored.instructions, skill.instructions);
  assert.equal(restored.active, false);
  assert.equal(restored.revision, 3);
  console.log("PASS isolated skill revisions and rollback");
  await post("skill", { action: "remove", id: skill.id }, key);
  await post(
    "plugin",
    {
      action: "connect",
      kind: "mail",
      host: "invalid",
      login: "a@b",
      secret: "fixture",
    },
    owner,
    400,
  );
  const mcp = await post("run", { agent: "mcp", query: "lookup_fixture" });
  assert.equal(mcp.toolCalls, 1);
  assert.match(JSON.stringify(payloads.at(-1)), /records/);
  assert.doesNotMatch(JSON.stringify(payloads.at(-1)), /Zugriff verweigert/);
  await post("run", { agent: "mcp", query: "Test" }, key, 422);
  await post("history/clear", {}, key);
  assert.equal((await state(key)).history.length, 0);
  assert.equal((await state()).history.length, 4);
  await update({ active: false });
  await request("/api/state", null, key, 401);
  console.log(
    "PASS skill installation, per-user preferences, connector gating, scoped reset",
  );
  const dom = new JSDOM(
    readFileSync(new URL("./index.html", import.meta.url), "utf8"),
    { url: base, runScripts: "outside-only", pretendToBeVisual: true },
  );
  const w = dom.window;
  w.scrollTo = () => {};
  w.localStorage.setItem("enterpriseLanguage", "de");
  const js = ["language.js", "workspace.js"].map(file =>
    readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
  w.fixture = await state();
  w.eval(js + "\nstate=window.fixture;render()");
  const el = (id) => w.document.getElementById(id);
  assert.equal(el("agentCards").children.length, 7);
  el("group").click();
  for (const k of ["Company Brain", "Analyse & Strategie"])
    Array.from(el("agentCards").children)
      .find((b) => b.textContent.includes(k))
      .click();
  assert.equal(el("send").disabled, false);
  assert.equal(el("integrations").children.length, 5);
  assert.equal(el("team").hidden, true);
  w.document.querySelector('[data-jump="plugins"]').click();
  assert.equal(el("plugins").hidden, false);
  console.log("PASS rendered group picker, plugins and navigation");
  w.close();
  if (process.env.BROWSER_EXECUTABLE_PATH || process.env.ENTERPRISE_BROWSER_TEST === "1") {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({
      executablePath: process.env.BROWSER_EXECUTABLE_PATH,

    });
    try {
      const page = await browser.newPage({
        locale: "de-DE",
        viewport: { width: 390, height: 844 },
      });
      page.setDefaultTimeout(5500);
      const errors = [];
      page.on("pageerror", error => errors.push(error.name));
      await page.route("**/*", route => new URL(route.request().url()).origin === base
        ? route.continue() : route.abort());
      await page.goto(base);
      await page.fill("#key", owner);
      await page.click("#signin");
      await page.click("#openProviders");
      await page
        .locator("#providers > details:first-of-type > summary")
        .click();
      for (const [id, part, url] of [
        ["openai", "OpenAI-Plattform", "platform.openai.com"],
        ["anthropic", "Claude Console", "platform.claude.com"],
        ["google", "Google AI Studio", "aistudio.google.com"],
      ]) {
        await page.selectOption("#providerChoice", id);
        const guide = page.locator("#providerGuide");
        assert.ok((await guide.textContent()).includes(part));
        assert.ok(
          (await guide.locator("a").first().getAttribute("href")).includes(url),
        );
        assert.equal(await guide.locator("li").count(), 4);
        assert.equal(await page.inputValue("#providerSecret"), "");
        await page.fill("#providerSecret", "not-a-real-key");
      }
      console.log(
        "PASS mobile Chromium three provider guides, links and field isolation",
      );
      await page.click('[data-jump="ops"]');
      for (const [label, expected] of [["Kundenanfrage", /menschlichen Freigabe/], ["Angebotsentwurf", /Preisen/], ["Rechnungseingang", /Keine Buchung oder Zahlung/]]) {
        if (label !== "Kundenanfrage") page.once("dialog", dialog => dialog.accept());
        await page.getByRole("button", {name: label, exact: true}).click();
        assert.equal(await page.inputValue("#flowBuilder input"), label);
        assert.match(await page.inputValue("#flowBuilder textarea"), expected);
        assert.equal(await page.locator("#flowBuilder button").filter({hasText:"+ Texter"}).count(),0);
      }
      const task = await page.inputValue("#flowBuilder textarea");
      await page.fill("#flowBuilder textarea", task + " Test");
      await page.getByText("Speichern & starten", { exact: true }).click();
      await page
        .locator("#flowBuilder [role=status]")
        .filter({ hasText: "fixture-" })
        .waitFor();
      await page.fill("#maintenance textarea", "Verbrauch?");
      await page.getByText("System prüfen", { exact: true }).click();
      await page
        .locator("#maintenance [role=status]")
        .filter({ hasText: "fixture-" })
        .waitFor();
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.deepEqual(errors, []);
      console.log("PASS mobile Chromium workflow and diagnosis");
    } finally {
      await browser.close();
    }
  }
  const person = await post(
    "users",
    { name: "Provider fixture", role: "employee", agents: ["writer"] },
    owner,
    201,
  );
  for (const [provider, id] of [
    ["anthropic", "claude-test"],
    ["google", "gemini-test"],
    ["openai", "gpt-7-test"],
  ]) {
    const local = person.token,
      model = provider + ":" + id,
      secret = "fixture-provider-" + provider;
    await post("providers", { action: "connect", provider, secret }, local);
    const meta = await state(local);
    assert.ok(!JSON.stringify(meta).includes(secret));
    assert.ok(!meta.models.includes("own:" + model));
    assert.ok(
      (await state()).modelCatalog.pending.some((m) => m.model === model),
    );
    await post("providers", { action: "approve", provider, model }, owner);
    assert.ok(!(await state()).models.includes("own:" + model));
    await post("model", { agent: "writer", model: "own:" + model }, owner, 403);
    await post("model", { agent: "writer", model: "own:" + model }, local);
    const answer = await post(
      "run",
      { agent: "writer", query: "Hallo" },
      local,
    );
    assert.equal(answer.answer, "provider-" + provider);
    await post("providers", { action: "disconnect", provider }, local);
    assert.equal((await state(local)).settings.writer, "auto");
    console.log("PASS isolated provider fixture", provider);
  }
  const ambiguous = await post("run", { agent: "knowledge", query: "ambiguous_lookup_fixture" });
  assert.equal(ambiguous.toolCalls, 0);
  assert.ok(JSON.stringify(payloads.at(-1)).includes("Ungültige Suchanfrage"));
  console.log("PASS ambiguous tool arguments rejected before retrieval");
  const receipts = await q(`SELECT count(*)::int AS total FROM ${ns}.lukas_verbrauch_aufrufe c
    JOIN ${ns}.lukas_verbrauch_auftraege a ON a.id=c.auftrag_id
    WHERE a.beendet_at IS NOT NULL AND c.status='ok' AND c.eingabe IS NOT NULL`);
  assert.ok(receipts.rows[0].total > 0, "Missing persisted usage");
  console.log("PASS persisted model calls", receipts.rows[0].total);
  const { nonce } = await post("restart", { preview: true });
  await post("restart", { nonce: "wrong" }, owner, 403);
  await post("restart", { nonce }, owner, 403);
  const callsBeforeRestart = payloads.length;
  const approved = await post("restart", { preview: true });
  await post("restart", approved, owner, 202);
  await new Promise((r) => setTimeout(r, 1600));
  assert.equal((await state()).user.role, "owner");
  await post("restart", approved, owner, 403);
  assert.equal(payloads.length, callsBeforeRestart, "Model called during restart");
  console.log("PASS runtime restart, retained owner and single-use approval");
} finally {
  child?.kill();
  provider.close();
  await q("DROP SCHEMA IF EXISTS " + ns + " CASCADE");
  await pool.end();
}
