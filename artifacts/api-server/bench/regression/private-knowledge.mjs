// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, [
      "--import",
      "tsx",
      fileURLToPath(import.meta.url),
      "worker",
    ]);
    const summary = report
      .split("\n")
      .filter((line) => line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_BACKGROUND_PAUSED: "true",
  });
  const { pool } = await import("@workspace/db");
  const q = (query, args) => pool.query(query, args);
  const failures = [];
  const check = async (label, run) => {
    try {
      await run();
      console.log("PASS", label);
    } catch (err) {
      failures.push(label + ": " + String(err.message).slice(0, 128));
    }
  };
  try {
    const {
      legeWissenAn: create,
      aendereWissen: update,
      ladeWissen: load,
    } = await import("../../src/lib/profile.ts");
    const { oeffentlichesWissen: forCustomer } =
      await import("../../src/lib/profile-status.ts");
    const { executeLukasTool: invoke } =
      await import("../../src/lib/lukas-tools.ts");
    const { riskFor } = await import("../../src/lib/policy.ts");
    const entry = (id) => ({
      titel: "Record " + id,
      inhalt: "Restricted " + id,
      bereich: "angebot",
    });
    const channels = ["telefon", "web", "whatsapp"];
    const isPrivate = (id) => {
      for (const channel of channels)
        assert.ok(
          !forCustomer(channel).includes(entry(id).inhalt),
          channel + " disclosed a private entry",
        );
    };
    await check(
      "new API entries, import defaults and malformed visibility are private",
      async () => {
        for (const [i, visible] of [
          undefined,
          null,
          "false",
          1,
          {},
        ].entries()) {
          const saved = await create({ ...entry(i), oeffentlich: visible });
          assert.equal(saved.oeffentlich, false);
          isPrivate(i);
        }
      },
    );
    await check(
      "a legacy insert with no explicit permission stays internal",
      async () => {
        const saved = await q(
          "INSERT INTO lukas_firmenwissen(titel,inhalt) VALUES ('Record 7', 'Restricted 7') RETURNING oeffentlich",
        );
        assert.equal(saved.rows[0].oeffentlich, false);
        await load();
        isPrivate(7);
      },
    );
    await check(
      "the chat tool cannot accidentally expose a new record or an internal edit",
      async () => {
        await invoke("firmenwissen_speichern", entry(8));
        const saved = (
          await q(
            "SELECT id,oeffentlich FROM lukas_firmenwissen WHERE titel='Record 8'",
          )
        ).rows[0];
        assert.equal(saved.oeffentlich, false);
        await invoke("firmenwissen_speichern", {
          ...entry(9),
          ersetzt: saved.id,
        });
        await load();
        isPrivate(9);
        assert.equal(
          (
            await q("SELECT inhalt FROM lukas_firmenwissen WHERE id=$1", [
              saved.id,
            ])
          ).rows[0].inhalt,
          entry(9).inhalt,
        );
      },
    );
    await check(
      "model-suggested publication requires a contextual approval",
      async () => {
        assert.equal(riskFor("firmenwissen_speichern", entry(12)), "R1");
        assert.equal(
          riskFor("firmenwissen_speichern", {
            ...entry(12),
            oeffentlich: true,
          }),
          "R2",
        );
        await invoke("firmenwissen_speichern", {
          ...entry(12),
          oeffentlich: true,
        });
        isPrivate(12);
      },
    );
    await check(
      "the operator can still share business hours and retract them",
      async () => {
        const saved = await create({ ...entry(20), oeffentlich: true });
        await update(saved.id, { inhalt: entry(21).inhalt });
        for (const channel of channels)
          assert.ok(forCustomer(channel).includes(entry(21).inhalt));
        await update(saved.id, { oeffentlich: false });
        isPrivate(21);
        const phone = await create({
          ...entry(30),
          bereich: "telefon",
          oeffentlich: true,
        });
        assert.ok(forCustomer("telefon").includes(entry(30).inhalt));
        assert.ok(!forCustomer("web").includes(entry(30).inhalt));
        await update(phone.id, { oeffentlich: false });
        isPrivate(30);
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Operator knowledge visibility");
}
