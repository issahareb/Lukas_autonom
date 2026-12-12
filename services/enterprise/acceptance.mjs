// Real HTTP acceptance test, run inside the deployment on loopback before serving customers.
// No fake model responses, no production accounts, no outgoing Slack messages.
// Temporary identities and document copies are removed after the test.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import pg from "pg";
import { executeSource } from "./sources.mjs";
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10000,
  max: 2,
});
const q = (sql, args = []) => pool.query(sql, args);
const marker = process.env.RAILWAY_GIT_COMMIT_SHA || "acceptance-v1";
const results = [];
const users = [];
const docs = [];
let child, owner, employee, restrictedDoc, employeeState, liveResult;
const secret = crypto.randomBytes(32).toString("hex");
const testTeam = "TACCEPTANCE";
const member = "UACCEPTANCE";
const prefix = "acceptance:" + crypto.randomUUID();
const base = "http://127.0.0.1:18081";
let token = process.env.ENTERPRISE_BOOTSTRAP_TOKEN;
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(
    "[ENTERPRISE ACCEPTANCE] " + JSON.stringify({ name, status, detail }),
  );
}
async function check(name, fn) {
  try {
    const result = await fn();
    report(name, "PASS", result ?? "verified");
    return true;
  } catch (e) {
    report(name, "FAIL", String(e.message).slice(0, 200));
    return false;
  }
}
function requireThat(value, message) {
  if (!value) throw Error(message);
}
async function call(path, { key, body, method } = {}) {
  const res = await fetch(base + path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...(key ? { authorization: "Bearer " + key } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(255000),
  });
  let data;
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, data };
}
async function slack({
  user = member,
  team = testTeam,
  command = "help",
  bad = false,
} = {}) {
  const body = new URLSearchParams({
    team_id: team,
    user_id: user,
    command: "/lukas",
    text: command,
    response_url: "https://example.invalid/no-callback",
  }).toString();
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = bad
    ? "v0=invalid"
    : "v0=" +
      crypto
        .createHmac("sha256", secret)
        .update("v0:" + ts + ":" + body)
        .digest("hex");
  const res = await fetch(base + "/slack/commands", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": ts,
      "x-slack-signature": sig,
    },
    body,
    signal: AbortSignal.timeout(8000),
  });
  return { status: res.status, data: await res.json() };
}
async function activate(code) {
  const r = await fetch(base + "/api/activate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  requireThat(r.status === 200, "Activation failed");
  return r.headers.get("set-cookie").split(";")[0].split("=")[1];
}
async function boot() {
  child = spawn(process.execPath, ["services/enterprise/server.mjs"], {
    env: {
      ...process.env,
      PORT: "18081",
      ENTERPRISE_BIND_HOST: "127.0.0.1",
      SLACK_SIGNING_SECRET: secret,
      SLACK_TEAM_ID: testTeam,
      SLACK_APP_ID: "",
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw Error("Acceptance server exited");
    try {
      const r = await fetch(base + "/health", {
        signal: AbortSignal.timeout(1000),
      });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("Acceptance server not ready");
}
try {
  requireThat(
    new URL(process.env.DATABASE_URL).pathname.endsWith("_test") &&
      ["127.0.0.1", "localhost"].includes(
        new URL(process.env.DATABASE_URL).hostname,
      ) &&
      process.env.ENTERPRISE_ISOLATED_DB === "true",
    "Dedicated DB required",
  );
  await q(
    "CREATE TABLE IF NOT EXISTS enterprise_acceptance (revision text PRIMARY KEY,finished_at timestamptz NOT NULL DEFAULT now(),results jsonb NOT NULL)",
  );
  const previous = (
    await q("SELECT results FROM enterprise_acceptance WHERE revision=$1", [
      marker,
    ])
  ).rows[0];
  if (previous) {
    console.log("[ENTERPRISE ACCEPTANCE] Already executed for " + marker);
    for (const r of previous.results)
      console.log("[ENTERPRISE ACCEPTANCE] " + JSON.stringify(r));
  } else {
    // Boot real service in private loopback. Never run mutation tests on a workspace
    // with existing customer history/accounts, because its policies intentionally clear history.
    requireThat(
      !(await q("SELECT FROM enterprise_users LIMIT 1")).rowCount,
      "Fresh database required",
    );
    await boot();
    token = await activate(token);
    await check("health_database", async () => {
      const r = await call("/health");
      requireThat(r.status === 200 && r.data.ok, "Health not ready");
      return r.data;
    });
    await check("unauthenticated_dashboard_api", async () => {
      const r = await call("/api/state");
      requireThat(r.status === 401, "Unauthenticated state was readable");
      return { http: r.status };
    });
    await check("owner_login", async () => {
      const r = await call("/api/state", { key: token });
      requireThat(
        r.status === 200 && r.data.user?.role === "owner",
        "Owner login failed",
      );
      owner = r.data;
      return {
        http: r.status,
        role: r.data.user.role,
        agents: r.data.agents.length,
        documents: r.data.docs.length,
        configuredModels: r.data.models,
        configuredSources: r.data.connections,
      };
    });
    requireThat(owner, "Cannot continue without owner login");
    const existing = (
      await q("SELECT count(*)::int AS n FROM enterprise_history")
    ).rows[0].n;
    if (owner.users.length > 1 || existing > 0) {
      report(
        "mutation_tests",
        "SKIP",
        "Workspace already contains users or history; no destructive test changes.",
      );
    } else {
      await check("create_personal_employee", async () => {
        const r = await call("/api/users", {
          key: token,
          body: { name: prefix, role: "employee", agents: ["knowledge"] },
        });
        requireThat(
          r.status === 201 && r.data.id && r.data.token,
          "User creation failed",
        );
        employee = r.data;
        users.push(employee.id);
        return { http: r.status };
      });
      requireThat(employee, "Cannot continue without test employee");
      const code = employee.token;
      employee.token = await activate(code);
      await check("activation_replay", async () =>
        requireThat(
          (await call("/api/activate", { body: { code } })).status === 401,
          "Reused code",
        ),
      );
      await check("employee_login_and_agent_scope", async () => {
        const r = await call("/api/state", { key: employee.token });
        requireThat(
          r.status === 200 &&
            r.data.user.role === "employee" &&
            r.data.agents.length === 1 &&
            r.data.agents[0].id === "knowledge" &&
            !r.data.users.length,
          "Employee scope mismatch",
        );
        employeeState = r.data;
        return {
          http: r.status,
          role: r.data.user.role,
          agents: r.data.agents.map((a) => a.id),
        };
      });
      await check("employee_cannot_create_users", async () => {
        const r = await call("/api/users", {
          key: employee.token,
          body: { name: "forbidden", role: "admin", agents: ["mail"] },
        });
        requireThat(r.status === 403, "Privilege escalation");
        return { http: r.status };
      });
      await check("forged_owner_role_denied", async () => {
        const r = await call("/api/run", {
          key: employee.token,
          body: {
            agent: "mail",
            query: "Postfach prüfen",
            user: "owner",
            role: "owner",
            model: "auto",
          },
        });
        requireThat(
          r.status === 422 && /Zugriff verweigert/.test(r.data.error),
          "Forbidden agent was not denied",
        );
        return { http: r.status };
      });
      await check("real_markdown_import", async () => {
        const publicDoc = owner.docs.find((d) =>
          d.source.includes("pr38-verification.md"),
        );
        requireThat(publicDoc, "Public reference document missing");
        const { rows } = await q(
          "SELECT body FROM enterprise_chunks WHERE doc_id=$1 ORDER BY id LIMIT 1",
          [publicDoc.id],
        );
        requireThat(rows.length, "Missing real source chunk");
        const r = await call("/api/docs", {
          key: token,
          body: {
            title: "Abnahmetest – Kopie eines öffentlichen Benchmarks",
            source: prefix,
            content: rows[0].body,
            roles: [],
            userIds: [],
          },
        });
        requireThat(r.status === 201 && r.data.id, "Import failed");
        restrictedDoc = r.data.id;
        docs.push(restrictedDoc);
        return { http: r.status };
      });
      await check("document_acl_before_retrieval", async () => {
        requireThat(
          restrictedDoc && employeeState,
          "Missing test prerequisites",
        );
        const r = await call("/api/state", { key: employee.token });
        requireThat(
          !r.data.docs.some((d) => d.id === restrictedDoc),
          "Private metadata leaked",
        );
        const result = await executeSource({
          pool,
          user: r.data.user,
          agent: "knowledge",
          tool: "search_knowledge",
          query: "Abnahmetest",
        });
        requireThat(
          !result.records.some((d) => d.id === "doc:" + restrictedDoc),
          "Private document leaked into retrieval",
        );
        return {
          visibleDocuments: r.data.docs.length,
          privateDocumentExcluded: true,
        };
      });
      await check("live_lukas_model_and_source", async () => {
        const r = await call("/api/run", {
          key: employee.token,
          body: {
            agent: "knowledge",
            query:
              "Rufe search_knowledge mit der Suchanfrage '12 gleichgewichtete Fälle Schema-Bytes' auf. Nenne aus dem öffentlichen PR-38-Verifikationsbericht die Anzahl der Schema-Bytes vor und nach der Optimierung und die Quellen-ID. Antworte kurz.",
            model: "auto",
          },
        });
        requireThat(
          r.status === 200,
          "Live model call failed: HTTP " +
            r.status +
            " " +
            String(r.data.error || ""),
        );
        requireThat(r.data.toolCalls >= 1, "No real retrieval tool call");
        requireThat(
          r.data.tokens && r.data.tokens.rein > 0 && r.data.tokens.raus > 0,
          "No actual provider usage",
        );
        const normalized = String(r.data.answer).replace(/[.,\s]/g, "");
        requireThat(
          normalized.includes("127360") && normalized.includes("30991"),
          "Benchmark values not grounded in retrieved source",
        );
        liveResult = r.data;
        return {
          provider: r.data.provider,
          model: r.data.model,
          tokens: r.data.tokens,
          toolCalls: r.data.toolCalls,
          rounds: r.data.rounds,
          answer: r.data.answer.slice(0, 600),
        };
      });
      await check("persistent_usage_and_audit", async () => {
        requireThat(liveResult, "Live source test did not pass");
        const r = await call("/api/state", { key: employee.token });
        const row = r.data.runs.find((x) => x.id === liveResult.id);
        requireThat(
          row?.status === "completed" && row.usage?.rein > 0,
          "Provider usage not persisted",
        );
        requireThat(
          r.data.events.some((x) => x.event === "source_read") &&
            r.data.events.some((x) => x.event === "denied"),
          "Audit events missing",
        );
        return { runStatus: row.status, usage: row.usage };
      });
      await check("bind_slack_member", async () => {
        const r = await call("/api/users/update", {
          key: token,
          body: {
            id: employee.id,
            role: "employee",
            active: true,
            agents: ["knowledge"],
            slackId: member,
          },
        });
        requireThat(r.status === 200, "Slack mapping failed");
        return { http: r.status };
      });
      await check("slack_invalid_signature", async () => {
        const r = await slack({ bad: true });
        requireThat(r.status === 401, "Invalid signature accepted");
        return { http: r.status };
      });
      await check("slack_wrong_workspace", async () => {
        const r = await slack({ team: "TWRONG" });
        requireThat(r.status === 403, "Wrong workspace accepted");
        return { http: r.status };
      });
      await check("slack_unknown_user", async () => {
        const r = await slack({ user: "UUNKNOWN" });
        requireThat(
          r.status === 200 &&
            /Kein freigegebenes/.test(r.data.text) &&
            r.data.response_type === "ephemeral",
          "Unknown Slack identity accepted",
        );
        return { http: r.status, privateReply: true };
      });
      await check("slack_signed_help", async () => {
        const r = await slack();
        requireThat(
          r.status === 200 &&
            r.data.response_type === "ephemeral" &&
            r.data.text.includes("knowledge") &&
            !r.data.text.includes("mail"),
          "Wrong Slack grants",
        );
        return { http: r.status, privateReply: true, agentScope: "knowledge" };
      });
      await check("slack_role_denial", async () => {
        const r = await slack({ command: "mail Postfach lesen" });
        requireThat(
          r.status === 200 &&
            r.data.response_type === "ephemeral" &&
            /Zugriff verweigert/.test(r.data.text),
          "Forbidden Slack tool accepted",
        );
        return { http: r.status, privateReply: true };
      });
      await check("slack_callback_ssrf_denial", async () => {
        const r = await slack({ command: "knowledge Benchmark" });
        requireThat(r.status === 400, "Unexpected callback host accepted");
        return { http: r.status };
      });
      await check("revocation", async () => {
        const r = await call("/api/users/update", {
          key: token,
          body: {
            id: employee.id,
            role: "employee",
            active: false,
            agents: [],
            slackId: member,
          },
        });
        requireThat(r.status === 200, "Revocation failed");
        const web = await call("/api/state", { key: employee.token }),
          s = await slack();
        requireThat(
          web.status === 401 && /Kein freigegebenes/.test(s.data.text),
          "Revoked access remained usable",
        );
        return { web: web.status, slack: s.status };
      });
    }
    report("invitation_provider", "SKIP", "No authorized recipient");
    report(
      "slack_workspace_delivery",
      "SKIP",
      "Signed local request tests are not a live installed Slack app test. Real workspace credentials required.",
    );
    for (const [name, configured] of Object.entries(owner.connections || {}))
      if (name !== "knowledge")
        report(
          "external_" + name,
          "SKIP",
          configured
            ? "Configured; not exercised against external customer data"
            : "No authorized test credentials configured",
        );
    await q(
      "INSERT INTO enterprise_acceptance(revision,results) VALUES($1,$2) ON CONFLICT(revision) DO UPDATE SET results=EXCLUDED.results,finished_at=now()",
      [marker, JSON.stringify(results)],
    );
  }
} catch (e) {
  report("acceptance_suite", "FAIL", String(e.message).slice(0, 200));
} finally {
  if (child) {
    child.kill("SIGTERM");
    await new Promise((r) => {
      const t = setTimeout(r, 1500);
      child.once("exit", () => {
        clearTimeout(t);
        r();
      });
    });
  }
  try {
    for (const doc of docs)
      await q("DELETE FROM enterprise_docs WHERE id=$1", [doc]);
    for (const uid of users) {
      await q("DELETE FROM enterprise_history WHERE user_id=$1", [uid]);
      await q("DELETE FROM enterprise_runs WHERE user_id=$1", [uid]);
      await q("DELETE FROM enterprise_events WHERE user_id=$1", [uid]);
      await q("DELETE FROM enterprise_users WHERE id=$1", [uid]);
    }
    if (users.length || docs.length)
      await q("UPDATE enterprise_policy SET version=version+1 WHERE id=1");
  } catch {
    report("temporary_test_cleanup", "FAIL", "Manual cleanup required");
  }
  await pool.end();
}
console.log(
  "[ENTERPRISE ACCEPTANCE] summary " +
    JSON.stringify({
      pass: results.filter((x) => x.status === "PASS").length,
      fail: results.filter((x) => x.status === "FAIL").length,
      skipped: results.filter((x) => x.status === "SKIP").length,
    }),
);

if (results.some((r) => r.status === "FAIL")) process.exitCode = 1;
