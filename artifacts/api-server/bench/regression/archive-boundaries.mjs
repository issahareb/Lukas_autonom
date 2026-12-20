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
    const { leseExportEin: restore } = await import("../../src/lib/backup.ts");
    const { speichereErinnerungen: save, zerlegeErinnerungen: split } =
      await import("../../src/lib/memory-import.ts");
    const { withoutPersonalKnowledge } =
      await import("@workspace/lukas-core/agent/knowledge-privacy");
    const { setzeSkillStatus: decide, skillLesen: read } =
      await import("../../src/lib/skills.ts");
    const { publishMemory } = await import("../../src/lib/memory-revisions.ts");
    const credential = "Bearer " + "Z".repeat(29);
    const archive = (tabellen) => ({
      format: "lukas-export",
      version: 1,
      tabellen,
    });
    const rows = async (sql, params) => (await q(sql, params)).rows;
    await check(
      "a knowledge transfer preserves current facts and never revives older versions",
      async () => {
        const past = await publishMemory(
          { content: "Contract A ends in 2024" },
          false,
        );
        await publishMemory(
          { content: "Contract A ends in 2028", ersetzt: past.id },
          false,
        );
        const result = await restore(
          archive({
            lukas_memories: [
              { content: "Contract A ends in 2024", category: "fact" },
              { content: "Contract B expired", gueltig_bis: "2025-01-01" },
              { content: "Contract C removed", ersetzt_durch: 5 },
              { content: "Contract D withdrawn", status: "retracted" },
              {
                content: "Contract E stays",
                category: "external",
                importance: 8,
                tags: ["contract"],
              },
              { content: "Contract E stays", category: "fact" },
              { content: "Contract F " + credential },
            ],
          }),
          { erinnerungen: true },
        );
        const current = await rows(
          "SELECT content,category FROM lukas_memories WHERE gueltig_bis IS NULL AND ersetzt_durch IS NULL ORDER BY id",
        );
        assert.deepEqual(
          current.map((r) => r.content),
          ["Contract A ends in 2028", "Contract E stays"],
        );
        assert.equal(current[1].category, "external");
        assert.equal(result.erinnerungen, 1);
      },
    );
    await check(
      "company imports cannot make missing or malformed publication flags public",
      async () => {
        await restore(
          archive({
            lukas_firmenwissen: [undefined, "false", 0, false, true].map(
              (flag, i) => ({
                titel: "Knowledge" + i,
                inhalt: "Test",
                oeffentlich: flag,
              }),
            ),
          }),
          { firmenwissen: true },
        );
        const list = await rows(
          "SELECT titel FROM lukas_firmenwissen WHERE oeffentlich",
        );
        assert.deepEqual(
          list.map((r) => r.titel),
          ["Knowledge4"],
        );
      },
    );
    await check(
      "archived procedure versions cannot reset numbering or bypass a learned trial",
      async () => {
        const skill = {
          name: "archive-review",
          beschreibung: "review",
          anleitung: "1. fetch_url read\n2. browse_page check",
          status: "aktiv",
          version: 25,
        };
        await q(
          "INSERT INTO lukas_skills(name,beschreibung,anleitung,status,version) VALUES ('archive-review','old','Previously approved','aktiv',6)",
        );
        await restore(
          archive({
            lukas_skills: [
              skill,
              {
                ...skill,
                herkunft: "destilliert",
                quelle: { release: { previousId: 42 } },
              },
            ],
          }),
          { skills: true },
        );
        const list = await rows(
          "SELECT * FROM lukas_skills WHERE name='archive-review' ORDER BY id",
        );
        assert.deepEqual(
          list.map((r) => r.version),
          [6, 7, 8],
        );
        assert.deepEqual(
          list.map((r) => r.status),
          ["aktiv", "entwurf", "entwurf"],
        );
        assert.equal(list[2].quelle.release, undefined);
        await assert.rejects(decide(list[2].id, "aktiv"));
        assert.match(await read("archive-review"), /Previously approved/);
      },
    );
    await check(
      "pasted credentials and isolated task imports do not enter personal memory",
      async () => {
        const raw = "Access " + credential;
        await assert.rejects(split(raw, "chatgpt"), /credential/i);
        assert.equal(
          await save(
            [{ inhalt: raw }, { inhalt: "Neutral approved preference" }],
            "chatgpt",
          ),
          1,
        );
        assert.equal(
          (await rows("SELECT 1 FROM lukas_memories WHERE content=$1", [raw]))
            .length,
          0,
        );
        await withoutPersonalKnowledge(async () => {
          await assert.rejects(
            save([{ inhalt: "Workshop sample" }], "chatgpt"),
          );
          await assert.rejects(
            restore(
              archive({ lukas_memories: [{ content: "Workshop sample" }] }),
              { erinnerungen: true },
            ),
          );
        });
      },
    );
    await check(
      "a partial validity marker still prevents a second correction",
      async () => {
        const prior = await publishMemory({ content: "Prior address" }, false);
        await q("UPDATE lukas_memories SET ersetzt_durch=$1 WHERE id=$1", [
          prior.id,
        ]);
        await assert.rejects(
          publishMemory(
            { content: "Phantom current", ersetzt: prior.id },
            false,
          ),
        );
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Personal knowledge archive safety");
}
