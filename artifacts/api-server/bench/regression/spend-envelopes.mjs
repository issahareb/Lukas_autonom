// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    console.log(
      runInFixture(
        url,
        ["--import", "tsx", fileURLToPath(import.meta.url), "worker"],
        { timeout: 100_000 },
      )
        .trim()
        .split("\n")
        .at(-1),
    );
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString());
    calls.push(request.model);
    if (request.model === "nostream" && request.stream) {
      res.writeHead(400);
      res.end("Streaming not supported");
      return;
    }
    if (request.model === "lost") {
      res.writeHead(503);
      res.end("fake outage");
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        id: "test_" + calls.length,
        model: request.model,
        choices: [{ message: { content: "good" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 2, completion_tokens: 1 },
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/v1";
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_LOCAL_BASE_URL: base,
  });
  const { pool } = await import("@workspace/db");
  const { callLukasModel } =
    await import("@workspace/lukas-core/model/model-client");
  const { mitVerbrauchsAuftrag: job } =
    await import("@workspace/lukas-core/usage/job");
  const { backgroundSpending, inSpendScope } =
    await import("@workspace/lukas-core/usage/spend-policy");
  const { verbrauchLeeren: flush } =
    await import("@workspace/lukas-core/usage/source");
  const call = (source, model = "fixture", options = {}) =>
    callLukasModel({
      route: {
        model,
        provider: "local",
        profile: "general",
        reason: "offline",
      },
      quelle: source,
      maxTokens: 20,
      allowFallback: false,
      signal: AbortSignal.timeout(6000),
      messages: [{ role: "user", content: "Synthetic input" }],
      ...options,
    });
  const blocked = async (fn, label) => {
    const count = calls.length;
    const result = await Promise.allSettled([fn()]);
    assert.equal(calls.length, count, label + " reached a provider");
    assert.equal(result[0].status, "rejected", label);
  };
  try {
    assert.equal(await backgroundSpending(), "missing");
    assert.equal(
      (await call("chat")).content,
      "good",
      "Interactive chat remains available",
    );
    for (const source of ["autonomie", "reflexion", "moltbook"])
      await blocked(() => call(source), source + " without an active envelope");
    await blocked(
      () =>
        job("autonomie", undefined, () =>
          job("unteragent", undefined, () => call("chat")),
        ),
      "nested reviewer",
    );
    process.env.LUKAS_FREE_LOCAL_ROUTE = JSON.stringify(["fixture", base]);
    assert.equal(await backgroundSpending(), "local");
    assert.equal(
      (await call("autonomie")).content,
      "good",
      "Pinned free model",
    );
    process.env.LUKAS_LOCAL_BILLABLE = "true";
    await blocked(
      () => call("autonomie"),
      "A paid proxy must not be reclassified as free",
    );
    delete process.env.LUKAS_LOCAL_BILLABLE;
    await blocked(() => call("autonomie", "other"), "Unlisted model");
    process.env.LUKAS_LOCAL_API_KEY = "fixture";
    assert.equal(await backgroundSpending(), "missing");
    await blocked(() => call("autonomie"), "Credentialed compatible gateway");
    delete process.env.LUKAS_LOCAL_API_KEY;
    process.env.LUKAS_FREE_LOCAL_ROUTE = JSON.stringify([
      "fixture",
      base + "/elsewhere",
    ]);
    await blocked(() => call("autonomie"), "Wrong endpoint");
    delete process.env.LUKAS_FREE_LOCAL_ROUTE;
    process.env.LUKAS_SPEND_ACCOUNT = "fixture";
    assert.equal(await backgroundSpending(), "unavailable");
    await blocked(() => call("autonomie"), "Ledger missing");
    await pool.query(
      await readFile(
        new URL("../../../../lib/lukas-core/spend.sql", import.meta.url),
        "utf8",
      ),
    );
    await pool.query(
      "INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES ('fixture',120,now()-interval '1 second',true)",
    );
    await pool.query(
      "INSERT INTO lukas_spend_routes VALUES ('fixture','local','fixture',30,10),('fixture','local','lost',20,10),('fixture','local','nostream',20,10)",
    );
    await blocked(() => call("autonomie"), "Expired account");
    assert.equal(await backgroundSpending(), "unavailable");
    await pool.query(
      "UPDATE lukas_spend_accounts SET expires_at=now()+interval '1 hour'",
    );
    assert.equal(await backgroundSpending(), "available");
    await blocked(
      () =>
        inSpendScope("autonomie", async () => {
          delete process.env.LUKAS_SPEND_ACCOUNT;
          try {
            return await call("unteragent");
          } finally {
            process.env.LUKAS_SPEND_ACCOUNT = "fixture";
          }
        }),
      "Account removed mid-job",
    );
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let late;
    await inSpendScope("autonomie", async () => {
      late = gate.then(() => call("chat"));
    });
    await blocked(async () => {
      release();
      return late;
    }, "Closed parent scope");
    await blocked(() => call("autonomie", "wrong"), "Unknown tariff");
    await blocked(
      () => call("autonomie", "fixture", { maxTokens: 31 }),
      "Excessive limit",
    );
    process.env.LUKAS_MODEL_FALLBACK_GENERAL = "local:fixture";
    const start = calls.length;
    assert.equal(
      (await call("autonomie", "lost", { allowFallback: true })).content,
      "good",
    );
    assert.deepEqual(calls.slice(start), ["lost", "fixture"]);
    assert.equal(
      (await call("autonomie", "nostream", { onDelta: () => {} })).content,
      "good",
      "A funded stream compatibility retry is a distinct attempt",
    );
    assert.deepEqual(calls.slice(start + 2), ["nostream", "nostream"]);
    const results = await Promise.allSettled(
      Array.from({ length: 32 }, (_, i) =>
        call(i % 2 ? "autonomie" : "unteragent"),
      ),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 8);
    assert.equal(calls.length - start, 12);
    assert.equal(
      (await pool.query("SELECT reserved_microusd FROM lukas_spend_accounts"))
        .rows[0].reserved_microusd,
      "120",
    );
    assert.equal(
      (await pool.query("SELECT * FROM lukas_spend_attempts")).rowCount,
      12,
    );
    await blocked(() => call("autonomie"), "No balance");
    assert.equal(await backgroundSpending(), "unavailable");
    console.log(
      "PASS autonomous background sources, helper inheritance, local identity, failed route, fallback and 32 concurrent requests at a fixed ceiling",
    );
  } finally {
    await flush();
    await pool.end();
    server.closeAllConnections();
    server.close();
  }
}
