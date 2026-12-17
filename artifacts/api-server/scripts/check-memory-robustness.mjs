// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// The task set is fixed before evaluating the candidate ranker. No generated
// answers are involved. Only a private database with synthetic content is used.
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import pg from "pg";
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";

const cards = [
  ["Wendt", "Bergmann", "Rechnung", "Lieferadresse", "Hafenstraße"],
  ["Arslan", "Fischer", "Bestellung", "Versanddatum", "Montag"],
  ["Voß", "Nguyen", "Reservierung", "Anzahlung", "sechzig"],
  ["Hein", "Schulte", "Anfrage", "Produktvariante", "blau"],
  ["Schön", "Wirth", "Umtausch", "Filiale", "Neumarkt"],
  ["Costa", "Kılıç", "Abholung", "Abholort", "Tor B"],
  ["Möller", "Mueller", "Angebot", "Ansprechpartner", "Elif"],
  ["Müller", "Müllner", "Reparatur", "Werkstatt", "Innenstadt"],
];

if (process.argv[2] !== "--check") {
  const url = process.env.ADMIN_DATABASE_URL;
  assert.ok(url, "Private PostgreSQL test server required");
  const admin = new pg.Client({ connectionString: url });
  const name = "memory_guard_" + randomUUID().replaceAll("-", "");
  const test = new URL(url);
  test.pathname = "/" + name;
  await admin.connect();
  await admin.query("CREATE DATABASE " + name);
  try {
    const env = {
      PATH: process.env.PATH,
      DATABASE_URL: test.href,
      NODE_ENV: "production",
      QA_OUTPUT: process.env.QA_OUTPUT,
    };
    for (const args of [
      ["lib/db/deploy.mjs"],
      ["--import", "tsx", fileURLToPath(import.meta.url), "--check", ...(process.argv[2] === "--context" ? ["--context"] : [])],
    ]) {
      const r = spawnSync(process.execPath, args, {
        env,
        timeout: 120_000,
        encoding: "utf8",
      });
      if (args.includes("--check")) console.log(r.stdout?.slice(-1200));
      assert.ifError(r.error);
      assert.equal(
        r.status,
        0,
        (r.stderr ?? "").replaceAll(test.href, "[db]").slice(-800),
      );
    }
  } finally {
    await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    await admin.end();
  }
} else if (process.argv[3] === "--context") {
  const { pool } = await import("@workspace/db");
  try {
    const { searchMemory, memoryContextFor } = await import("../src/lib/memory-retrieval.ts");
    const { evaluate } = await import("./check-memory-context.mjs");
    await evaluate(pool, searchMemory, memoryContextFor);
  } finally {
    await pool.end();
  }
} else {
  assert.match(
    new URL(process.env.DATABASE_URL).pathname,
    /^\/memory_guard_[a-f0-9]{32}$/,
  );
  const { pool } = await import("@workspace/db");
  const { searchMemory } = await import("../src/lib/memory-retrieval.ts");
  const { identityConstraint } = await import("../src/lib/memory-evidence.ts");
  assert.ok(
    identityConstraint("Termin von Frau O’Connor?")("Termin von O'Connor"),
  );
  assert.ok(
    !identityConstraint("Termin von Frau O’Connor?")("Termin von Connor"),
  );
  assert.ok(!identityConstraint("Frau Dr. Zöllner")("Herr Zöllner-Schmitt"));
  assert.ok(
    identityConstraint("Was steht in RE-2026-1234?")(
      "Dokument re-2026-1234.pdf",
    ),
  );
  assert.ok(
    !identityConstraint("Was steht in RE-2026-1234?")(
      "Dokument RE-2026-1234-X",
    ),
  );
  const results = [];
  const set = async (list) => {
    await pool.query("DELETE FROM lukas_memories");
    for (const [text, days = 1, importance = 7, expired = false] of list)
      await pool.query(
        "INSERT INTO lukas_memories(content,category,importance,created_at,gueltig_bis) VALUES ($1,'fact',$2,now()-$3::int*interval '1 day',CASE WHEN $4::boolean THEN now()-interval '1 day' END)",
        [text, importance, days, expired],
      );
  };
  const measure = async (id, question, expected, forbid) => {
    const rows = await searchMemory(question, 5);
    const rank =
      expected === null
        ? null
        : rows.findIndex((x) => x.text.includes(expected)) + 1;
    const bad = forbid ? rows.some((x) => x.text.includes(forbid)) : false;
    results.push({
      id,
      rank,
      count: rows.length,
      bad,
      pass: (expected === null ? rows.length === 0 : rank === 1) && !bad,
    });
  };
  try {
    for (const [i, [surname, other, item, field, value]] of cards.entries()) {
      const who = i % 2 ? "Herr" : "Frau";
      const code = "BA-" + (910300 + i);
      const near = code + "1";
      const title = who + " " + surname;
      const ask =
        "Welche " + field + " ist für " + item + " " + code + " hinterlegt?";
      const fact =
        item + " " + code + " hat als " + field + " den Eintrag " + value + ".";
      const wrong =
        item + " " + near + " hat als " + field + " den Eintrag falsch.";
      await set([
        [fact, 242],
        [wrong, 0, 9],
      ]);
      await measure("exact-" + i, ask, value, "falsch");
      await measure(
        "unknown-code-" + i,
        ask.replace(code, "BA-" + (990400 + i)),
        null,
      );
      await set([
        [title + " hat als " + field + " den Eintrag " + value + ".", 308],
        [
          who + " " + other + " hat als " + field + " den Eintrag falsch.",
          0,
          10,
        ],
      ]);
      const query = "Welche " + field + " hat " + title + "?";
      await measure("person-" + i, query.normalize("NFD"), value, "falsch");
      await measure(
        "unknown-person-" + i,
        query.replace(surname, "Alvarez"),
        null,
      );
      await set([
        [fact, 300, 9, true],
        [
          item + " " + code + " hat als " + field + " den Eintrag aktuell.",
          1,
          5,
        ],
      ]);
      await measure("superseded-" + i, ask, "aktuell", value + ".");
      await set([
        [item + " hat als " + field + " den Eintrag " + value + ".", 251, 8],
        [item + " wurde archiviert.", 1, 6],
      ]);
      await measure(
        "old-" + i,
        "Welche " + field + " hat die " + item + "?",
        value,
      );
      await set([
        [item + " hat als " + field + " den Eintrag " + value + ".", 2, 7],
        [(item + " " + field + " ").repeat(4), 1, 10],
      ]);
      await measure(
        "repetition-" + i,
        "Welche " + field + " hat die " + item + "?",
        value,
      );
      await set([
        [fact, 300, 6],
        [wrong, 10, 7],
      ]);
      const both = await searchMemory("Vergleiche " + code + " mit " + near, 5);
      results.push({
        id: "comparison-" + i,
        pass:
          both.some((x) => x.text.includes(value)) &&
          both.some((x) => x.text.includes("falsch")),
        count: both.length,
      });
    }
    const fail = results.filter((r) => !r.pass).map((r) => r.id);
    console.log(
      JSON.stringify({
        tasks: results.length,
        passed: results.length - fail.length,
        fail,
      }),
    );
    if (process.env.QA_OUTPUT)
      writeFileSync(
        process.env.QA_OUTPUT,
        JSON.stringify(results, null, 2) + "\n",
        { flag: "wx", mode: 0o600 },
      );
    assert.equal(results.length, 64);
    assert.deepEqual(fail, []);
  } finally {
    await pool.end();
  }
}
