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
    const { searchMemory, memoryContextFor } =
      await import("../../src/lib/memory-retrieval.ts");
    const { projektGedachtnis: render } =
      await import("../../src/lib/project-context.ts");
    const add = async (content, tags = [], age = 90, category = "fact") =>
      (
        await q(
          "INSERT INTO lukas_memories(content,category,importance,tags,created_at) VALUES ($1,$2,7,$3,now()-$4*interval '1 day') RETURNING id",
          [content, category, JSON.stringify(tags), age],
        )
      ).rows[0].id;
    const cases = [
      ["Womit prüfen wir Rechnungen?", "Rechnungsprüfung", "Rechnungen"],
      ["Womit steuern wir Maschinen?", "Maschinensteuerung", "Maschinen"],
      ["Wie lagern wir Produkte?", "Produktlagerung", "Produkte"],
      ["Wo bearbeiten wir Aufträge?", "Auftragsbearbeitung", "Aufträge"],
    ];
    for (const [question, noun, subject] of cases) {
      const obsolete = await add(
        "Für die " + noun + " nutzten wir vormals Delta.",
        [],
        300,
      );
      const current = await add(
        "Für die " + noun + " verwenden wir jetzt Epsilon.",
        [],
        16,
      );
      for (let index = 0; index < 12; index++)
        await add(
          subject + " sind heute angekommen, Vorgang " + index + ".",
          [],
          1,
        );
      await check("inflection and compound ranking " + noun, async () => {
        const hits = await searchMemory(question);
        assert.equal(
          hits[0]?.id,
          current,
          "ranked a recent unrelated observation before the current procedure",
        );
        assert.ok(
          hits.some((h) => h.id === obsolete),
          "do not silently discard a distinct older source",
        );
        assert.ok(
          !hits[0]?.text.includes(subject + " " + noun),
          "source text must stay unchanged",
        );
      });
    }
    await check(
      "a confirmed topical tag can retrieve several older, unrelated-looking notes for the same person",
      async () => {
        const keys = [];
        for (const entry of [
          "Leila pays by card.",
          "Leila asks for a receipt.",
          "Leila needs a purchase number.",
        ])
          keys.push(await add(entry, ["purchasing"], 348));
        for (let index = 0; index < 11; index++)
          await add("Leila sent a message about invoice " + index + ".", [], 0);
        await add("Samuel needs a corporate card.", ["purchasing"], 0);
        const external = await add(
          "Leila was seen in town.",
          ["purchasing"],
          0,
          "external",
        );
        const hits = await searchMemory("Leila purchasing", 5);
        assert.equal(hits.filter((h) => keys.includes(h.id)).length, 3);
        assert.ok(
          !hits.some((h) => h.text.includes("Samuel") || h.id === external),
        );
        assert.ok(
          hits.every((h) => !h.text.includes("purchasing")),
          "no synthetic keyword in quotations",
        );
      },
    );
    await check(
      "a related trait is not direct confirmation of a queried property",
      async () => {
        for (const [q, text] of [
          ["Ist Juna volljährig?", "Juna goes to university."],
          ["Is Harriet certified?", "Harriet completed a course."],
          ["Ist Oskar versichert?", "Oskar hat eine private Anschrift."],
          ["Is Melanie eligible?", "Melanie requested a quote."],
        ]) {
          assert.match(
            render(q, [{ id: 2, kind: "memory", text }]),
            /^\[Teiltreffer/,
          );
        }
        for (const [q, text] of [
          ["Ist Juna volljährig?", "Juna ist noch nicht volljährig."],
          ["Is Harriet certified?", "Harriet is certified."],
          ["Is Melanie eligible?", "Melanie is not eligible."],
        ])
          assert.doesNotMatch(
            render(q, [{ id: 2, kind: "memory", text }]),
            /^\[Teiltreffer/,
          );
      },
    );
    await check(
      "no tag creates a result by itself or revives an expired memory",
      async () => {
        const id = await add("Neutral entry", ["arbitrary"]);
        assert.equal(await memoryContextFor("arbitrary"), "");
        await q("UPDATE lukas_memories SET gueltig_bis=now() WHERE id=$1", [
          id,
        ]);
        assert.equal(await memoryContextFor("Neutral arbitrary"), "");
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(
    failures,
    [],
    "Personal recall, generalization and confidence",
  );
}
