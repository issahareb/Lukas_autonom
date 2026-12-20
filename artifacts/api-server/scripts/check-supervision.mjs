// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run with node --import tsx in the API workspace and a loopback admin DB.
import assert from "node:assert/strict";
import pg from "pg";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
const url = new URL(process.env.ADMIN_DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
if (!process.argv.includes("--worker")) {
  const admin = new pg.Client({ connectionString: url.href });
  const name = "qa_supervision_" + randomBytes(8).toString("hex");
  await admin.connect();
  await admin.query("CREATE DATABASE " + name);
  url.pathname = "/" + name;
  try {
    process.env.DATABASE_URL = url.href;
    const migrate = spawnSync("npm", ["run", "db:deploy"], {
      cwd: new URL("../../../", import.meta.url),
      stdio: "inherit",
    });
    assert.equal(migrate.status, 0);
    const worker = spawnSync(
      process.execPath,
      ["--import", "tsx", process.argv[1], "--worker"],
      { stdio: "inherit", timeout: 60000 },
    );
    assert.equal(worker.status, 0);
  } finally {
    await admin.query("DROP DATABASE " + name);
    await admin.end();
  }
} else {
  const testdb = new URL(process.env.DATABASE_URL);
  assert.equal(testdb.hostname, "127.0.0.1");
  assert(/^\/qa_supervision_[0-9a-f]{16}$/.test(testdb.pathname));
  let pool,
    calls = 0;
  const fixture = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const p = JSON.parse(body);
    assert.equal(p.model, "qa-review");
    assert(!p.tools?.length);
    calls++;
    const pass = !body.includes("bad-output");
    const grade = {
      pass,
      reason: pass ? "ok" : "unsupported",
      routine: ["scope", "numbers", "outcome"],
    };
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        model: p.model,
        usage: { prompt_tokens: 22, completion_tokens: 10 },
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: JSON.stringify(grade) },
          },
        ],
      }),
    );
  });
  try {
    await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    Object.assign(process.env, {
      LUKAS_SUPERVISION: "true",
      LUKAS_BACKGROUND_PAUSED: "false",
      LUKAS_REVIEW_MODELS: "local:qa-author,local:qa-review",
      LUKAS_LOCAL_BASE_URL:
        "http://127.0.0.1:" + fixture.address().port + "/v1",
      LUKAS_FREE_LOCAL_ROUTE: JSON.stringify(["qa-review", "http://127.0.0.1:" + fixture.address().port + "/v1"]),
    });
    delete process.env.LUKAS_LOCAL_API_KEY;
    ({ pool } = await import("@workspace/db"));
    const q = pool.query.bind(pool);
    const { initReviews, submitReview, processReview, claimWake, routineFor } =
      await import("../src/lib/autonomy-review.ts");
    const { pickReviewer, grade, learned, remember } =
      await import("../src/lib/supervision.ts");
    await Promise.all([initReviews(), initReviews()]);
    await q(
      "INSERT INTO lukas_goals(title,description) VALUES('QA','Beispiel')",
    );
    assert(!(await claimWake()));
    await q("UPDATE lukas_wake SET changed_at=now()-interval '10 seconds'");
    assert.equal(
      (await Promise.all(Array.from({ length: 8 }, claimWake))).filter(Boolean)
        .length,
      1,
    );
    console.log("PASS event coalescing across eight workers");
    const successfulStep = JSON.stringify([{tool:"github_read_path",ok:true}]);
    const submit = async (draft, evidence = successfulStep) => {
      const id = (
        await q(
          "INSERT INTO lukas_episodes(kind) VALUES('autonomer_lauf') RETURNING id",
        )
      ).rows[0].id;
      await submitReview(
        id,
        "Berechne Kosten",
        draft,
        ["local:qa-author"],
        evidence,
      );
      return id;
    };
    // A deterministic rejection must survive the database transaction.
    // No synthetic model charge and no extra reviewer request are allowed.
    for (const evidence of ["[]", '[{"tool":"feel","ok":true}]', '[{"tool":"read_file","ok":false}]']) {
      const id = await submit("Unsubstantiated success", evidence);
      await Promise.all([processReview(), processReview()]);
      const record = (await q("SELECT summary,details FROM lukas_episodes WHERE id=$1", [id])).rows[0];
      assert.match(record.summary, /abgelehnt/);
      assert.equal(record.details.review, "unsupported");
      assert.equal(record.details.reviewer, "deterministisch");
      assert.ok(record.details.hinweis.length > 0);
      assert.equal((await q("SELECT 1 FROM lukas_review_queue WHERE episode=$1", [id])).rowCount,0);
      assert.equal((await q("SELECT 1 FROM lukas_review_log WHERE job=$1", [String(id)])).rowCount,0);
      assert.equal(calls,0);
    }
    console.log("PASS deterministic rejection is retained without paid usage or synthetic samples");
    for (let i = 0; i < 3; i++) {
      const id = await submit("QA-Draft " + i);
      await Promise.all(Array.from({ length: 5 }, processReview));
      assert.equal(calls, i + 1);
      assert.equal(
        (await q("SELECT summary FROM lukas_episodes WHERE id=$1", [id]))
          .rows[0].summary,
        "QA-Draft " + i,
      );
      assert.equal(Boolean(await routineFor("Kosten")), i === 2);
    }
    console.log(
      "PASS single claim, reviewer isolation and three successes before reuse",
    );
    assert(!(await learned(q, "other", "numbers")));
    assert(!(await routineFor("Recherche")));
    const bad = await submit("bad-output");
    await processReview();
    assert.match(
      (await q("SELECT summary FROM lukas_episodes WHERE id=$1", [bad])).rows[0]
        .summary,
      /abgelehnt/,
    );
    assert(!(await routineFor("Kosten")));
    const interrupted = await submit("ambiguous");
    await q(
      "UPDATE lukas_review_queue SET claimed_at=now()-interval '3 minutes' WHERE episode=$1",
      [interrupted],
    );
    await processReview();
    assert.equal(calls, 4);
    assert.equal(
      (await q("SELECT count(*)::int AS n FROM lukas_review_queue")).rows[0].n,
      0,
    );
    assert.throws(() =>
      grade('{"pass":true,"reason":"ok","routine":["shell","numbers"]}'),
    );
    await assert.rejects(pickReviewer(q, "x", "x", ["local:a"], ["local:a"]));
    for (const reviewer of ["local:x", "local:y"])
      for (let i = 0; i < 5; i++)
        await remember(q, "qa", reviewer + i, "qa", {
          reviewer,
          tokens: reviewer === "local:y" ? 90 : 150,
          pass: true,
          reason: "ok",
          routine: ["scope", "numbers"],
        });
    assert.equal(
      await pickReviewer(
        q,
        "qa",
        "qa",
        ["local:x", "local:y"],
        ["local:worker"],
      ),
      "local:y",
    );
    console.log(
      "PASS rejection, quarantine without replay, policy isolation and token routing",
    );
  } finally {
    fixture.close();
    await pool?.end();
  }
  process.exit(0);
}
