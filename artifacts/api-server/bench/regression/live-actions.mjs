// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";

const mode = process.argv[2];
const run = (url, phase) =>
  runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), phase], {
    flags: { DATABASE_POOL_MAX: "3" },
  })
    .trim()
    .split("\n")
    .at(-1);
if (!mode) {
  await withPostgres(async (_db, url) => console.log(run(url, "work")));
} else {
  const url = privateUrl(process.env.DATABASE_URL).href;
  const { pool } = await import("@workspace/db");
  const personal = await import("../../src/lib/action-ledger.ts");
  const core = {
    ...(await import("@workspace/lukas-core/agent/action-ledger")),
    ...(await import("@workspace/lukas-core/agent/action-lease")),
  };
  const { createActions, schema } = await import("../../../../services/enterprise/actions.mjs");
  const q = (sql, params) => pool.query(sql, params);
  let observations = [];
  const fetcher = async () => {
    observations.push(JSON.parse(run(url, "sweep")));
    return Response.json({ id: "result", url: "https://app.clickup.com/t/result" });
  };
  const actions = createActions({ q, connect: () => pool.connect(), core, fetcher });
  try {
    if (mode === "sweep") {
      const counts = [await personal.markiereVerwaisteAktionen(), await actions.orphaned()];
      console.log(JSON.stringify(counts));
    } else {
      await q("CREATE TABLE enterprise_users(id text PRIMARY KEY)");
      await q("INSERT INTO enterprise_users VALUES('owner')");
      await q(schema);
      const config = { ENTERPRISE_CLICKUP_LIST_IDS: "111", ENTERPRISE_CLICKUP_TOKEN: "fake" };
      const user = { role: "owner", id: "owner" };
      const proposal = await actions.propose(
        user,
        "project",
        "clickup_task",
        { list_id: "111", name: "Live" },
        config,
      );
      await personal.mitAktionsbuch("mcp_call", { tool: "test", server: "offline", args: {} }, 42, async () => {
        await actions.decide(user, proposal.id, true, { allowed: () => true, config: async () => config });
        observations.push(JSON.parse(run(url, "sweep")));
        return "ok";
      });
      assert.deepEqual(
        observations,
        [
          [0, 0],
          [0, 0],
        ],
        "A new server must not claim work held by an active peer",
      );
      assert.deepEqual(
        (await q("SELECT status FROM lukas_aktionen UNION ALL SELECT status FROM enterprise_actions")).rows,
        [{ status: "erfolgreich" }, { status: "erfolgreich" }],
      );
      assert.equal((await q("SELECT * FROM lukas_meldungen")).rowCount, 0);
      assert.equal(
        (
          await q(
            "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rows[0].n,
        0,
      );
      await q(
        "INSERT INTO lukas_aktionen (werkzeug, fingerabdruck, updated_at) VALUES ('mcp_call','legacy',now()-interval '2 hours')",
      );
      await q(
        "INSERT INTO enterprise_actions(user_id,agent,kind,payload,status,updated_at) VALUES ('owner','project','clickup_task','{}','reserviert',now()-interval '2 hours')",
      );
      assert.equal(await personal.markiereVerwaisteAktionen(), 1, "An empty legacy owner is not a live process");
      assert.equal(await actions.orphaned(), 1, "A missing legacy owner must be recovered");
      assert.equal(await personal.markiereVerwaisteAktionen(), 0);
      assert.equal(await actions.orphaned(), 0);
      assert.equal((await q("SELECT * FROM lukas_meldungen")).rowCount, 1);
      console.log("PASS overlapping Personal and Enterprise dispatches survive a second worker starting twice");
    }
  } finally {
    await pool.end();
  }
}
