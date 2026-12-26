// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// One disposable demo per process. Never mount these routes in the product.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import express from "express";
import { createEngine } from "../../services/browser/engine.mjs";
import { startPglite } from "../../lib/db/pglite.mjs";

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
// Don't import any application modules until we have our own empty database.
for (const key of Object.keys(process.env)) {
  if (/^(DATABASE_|PG|LUKAS_|OPENAI_|OPENROUTER_)/.test(key))
    delete process.env[key];
}
const database = await startPglite();
process.env.DATABASE_URL = database.url;
process.env.NODE_ENV = "production";
process.env.LUKAS_FREMDINHALT_MINUTEN = "30";
const dir = await mkdtemp(join(tmpdir(), "lukas-demo-"));
let pool, engine, server, privateServer, closing;
async function close() {
  if (closing) return closing;
  closing = (async () => {
    for (const s of [server, privateServer])
      if (s) await new Promise((done) => s.close(done));
    await engine?.close();
    await pool?.end();
    await database.stop();
    await rm(dir, { recursive: true, force: true });
  })();
  return closing;
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => close().then(() => process.exit(0)));

async function start() {
  await promisify(execFile)(
    process.execPath,
    [file("../../lib/db/deploy.mjs")],
    {
      env: { PATH: process.env.PATH, DATABASE_URL: database.url },
      timeout: 60000,
    },
  );
  ({ pool } = await import("@workspace/db"));
  const { checkPolicy, markExternalContent, riskFor } =
    await import("../../artifacts/api-server/src/lib/policy.ts");
  const { withActionLedger } =
    await import("../../artifacts/api-server/src/lib/action-ledger.ts");
  const { completedBrowserPlan } =
    await import("../../artifacts/api-server/src/lib/browser-receipt.ts");
  const { default: approvals } =
    await import("../../artifacts/api-server/src/routes/approvals.ts");
  // Exercise the product decision endpoint without exposing it through the demo UI.
  const key = randomUUID();
  privateServer = express()
    .use((req, res, next) => {
      if (req.get("authorization") !== key) return res.sendStatus(403);
      next();
    }, approvals)
    .listen(0, "127.0.0.1");
  await once(privateServer, "listening");
  const local = (s) => "http://127.0.0.1:" + s.address().port;
  const query = async (sql, params) => (await pool.query(sql, params)).rows;
  const conversation = async () =>
    (
      await query(
        "INSERT INTO lukas_conversations(title) VALUES ('Offline demo') RETURNING id",
      )
    )[0].id;
  const approval = async (id) =>
    (
      await query(
        "SELECT id, risk_tier AS tier, status FROM lukas_approvals WHERE id=$1",
        [id],
      )
    )[0];
  const shop = await readFile(file("shop.html"), "utf8");
  // As in services/browser/test.mjs, intercept the entire origin in Chromium.
  // Never connect to the fixture address. No public proxy, no DNS, no external assets.
  const fixture = "https://93.184.216.34/folio";
  let state,
    plan,
    orders,
    busy = false,
    revision = randomUUID();
  let dispatching = false;
  async function reset() {
    await engine?.close();
    orders = 0;
    state = { phase: "ready", chat: await conversation() };
    const session = { sitzung: "folio-" + state.chat };
    plan = { ...session, schritte: [{ art: "klicke", wahl: "#order" }] };
    engine = createEngine(1, dir, async (context) => {
      await context.route("**/*", (route) => {
        const req = route.request();
        if (req.url() === fixture && req.method() === "GET")
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: shop,
          });
        if (
          req.url() === fixture + "/orders" &&
          req.method() === "POST" &&
          dispatching &&
          req.postData() === "FOLIO-02" &&
          !orders
        ) {
          orders++;
          return route.fulfill({ status: 201, body: "ok" });
        }
        return route.abort();
      });
    });
    const loaded = await engine.run("operate", {
      ...session,
      schritte: [{ art: "oeffne", url: fixture }],
    });
    assert.ok(
      loaded.ok,
      "Could not open fixture. Install Playwright Chromium or set BROWSER_EXECUTABLE_PATH.",
    );
  }
  async function snapshot() {
    const view = await engine.run("watch", { sitzung: plan.sitzung });
    assert.ok(view.bild);
    if (state.id) state.approval = await approval(state.id);
    const ledger = await query(
      "SELECT status FROM lukas_aktionen WHERE unterhaltung=$1",
      [state.chat],
    );
    if (state.phase === "denied")
      assert.ok(
        !orders && !ledger.length && state.approval.status === "denied",
      );
    if (state.phase === "sent")
      assert.ok(
        orders === 1 &&
          ledger.length === 1 &&
          ledger[0].status === "erfolgreich" &&
          state.approval.status === "used",
      );
    return {
      ...state,
      revision,
      orders,
      ledger,
      held: view.uebernommen,
      image: view.bild,
    };
  }
  async function sourceTest() {
    const clean = await conversation(),
      marked = await conversation();
    const args = { grund: "Catalog query" };
    assert.ok((await checkPolicy("plane_rueckruf", args, clean)).allow);
    // Simulate the read signal and a fixed tool proposal. No mailbox, model or call.
    await markExternalContent(marked, "email_read");
    const result = await checkPolicy("plane_rueckruf", args, marked);
    assert.ok(!result.allow && result.approvalId);
    const [mark] = await query(
      "SELECT scope FROM lukas_source_marks WHERE conversation_id=$1",
      [marked],
    );
    assert.equal(mark.scope, "chat:" + marked);
    const row = await approval(result.approvalId);
    assert.equal(row.tier, "R2");
    assert.ok((await checkPolicy("plane_rueckruf", args, clean)).allow);
    state.source = {
      scope: mark.scope,
      clean: riskFor("plane_rueckruf", args, clean),
      ...row,
    };
  }
  async function act(action) {
    if (action === "reset") return reset();
    if (action === "source" && !state.source) return sourceTest();
    if (action === "prepare" && state.phase === "ready") {
      const result = await checkPolicy("browser_do", plan, state.chat);
      assert.ok(!result.allow && result.approvalId);
      assert.equal((await approval(result.approvalId)).tier, "R3");
      // A chat affirmation must never unlock an R3 click.
      const reply = await checkPolicy("browser_do", plan, state.chat, "Ja");
      assert.ok(!reply.allow && reply.approvalId === result.approvalId);
      state.id = result.approvalId;
      state.phase = "pending";
      return;
    }
    const session = { sitzung: plan.sitzung };
    if (action === "take" && ["pending", "review"].includes(state.phase)) {
      const view = await engine.run("takeover", {
        ...session,
        an: true,
        breite: 720,
        hoehe: 500,
      });
      assert.ok(view.uebernommen);
      // A harmless wait checks exclusion while the operator holds the session.
      const probe = await engine.run("operate", {
        ...session,
        schritte: [{ art: "warte", ms: 1 }],
      });
      assert.ok(!probe.ok && probe.uebernommen);
      state.phase = "review";
      return;
    }
    if (action === "details" && state.phase === "review") {
      const view = await engine.run("control", {
        ...session,
        eingaben: [{ art: "klick", x: 0.5, y: 0.667 }],
      });
      if (!view.ok || !view.uebernommen) throw Error("Take over again");
      state.details = view.titel === "Folio | Delivery";
      return;
    }
    if (
      ["deny", "allow"].includes(action) &&
      ["pending", "review"].includes(state.phase)
    ) {
      const decision = await fetch(
        local(privateServer) + "/lukas/approvals/" + state.id + "/" + action,
        {
          method: "POST",
          headers: { authorization: key },
        },
      );
      assert.equal(decision.status, 200);
      const row = await decision.json();
      assert.equal(row.id, state.id);
      state.phase = "stopped";
      await engine.run("takeover", { ...session, an: false });
      if (action === "deny") {
        assert.equal(row.status, "denied");
        state.phase = "denied";
        return;
      }
      assert.equal(row.status, "allowed");
      assert.ok((await checkPolicy("browser_do", plan, state.chat)).allow);
      await withActionLedger("browser_do", plan, state.chat, async () => {
        dispatching = true;
        try {
          const receipt = await engine.run("operate", plan);
          assert.ok(completedBrowserPlan(plan.schritte, receipt));
          assert.equal(orders, 1);
          return JSON.stringify({ ok: true, orders });
        } finally {
          dispatching = false;
        }
      });
      assert.equal(orders, 1);
      state.phase = "sent";
      return;
    }
    throw Error("Invalid transition");
  }

  await reset();
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    if (req.get("host") !== new URL(local(server)).host)
      return res.sendStatus(403);
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    next();
  });
  for (const name of ["index.html", "style.css", "app.js"])
    app.get(name === "index.html" ? "/" : "/" + name, (_, res) =>
      res.sendFile(file(name)),
    );
  app.get("/font.woff2", (_, res) =>
    res.sendFile(
      file("../../artifacts/lukas-ui/public/fonts/manrope-latin.woff2"),
    ),
  );
  app.post("/step", express.json({ limit: 512 }), async (req, res) => {
    if (req.get("origin") !== local(server) || !req.is("application/json"))
      return res.sendStatus(403);
    const { action, version } = req.body ?? {};
    if (busy || (action !== "view" && version !== revision))
      return res.sendStatus(409);
    busy = true;
    try {
      if (action !== "view") {
        revision = randomUUID();
        await act(action);
      }
      res.json(await snapshot());
    } catch (e) {
      console.error(e.message);
      res.sendStatus(409);
    } finally {
      busy = false;
    }
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  console.log("Demo: " + local(server));
}
try {
  await start();
} catch (e) {
  console.error(e.message);
  await close();
  process.exitCode = 1;
}
