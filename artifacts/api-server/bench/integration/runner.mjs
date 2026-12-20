#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The integration run — real infrastructure instead of dummies. What makes it different from offline
 * run is that it runs a real Postgres, real HTTP forwards, two real processes and a real browser.
 * This takes seconds instead of milliseconds and takes more than node — but it measures things that
 * a dummy can’t show in principle. External services are NOT touched: no model calls, no text
 * messages, no GitHub, no Moltbook. This is Live Mode, and it's very separate.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";

const HIER = new URL(".", import.meta.url).pathname;
const ERGEBNISSE = `${HIER}../results`;
const MODULE = ["postgres", "netz", "nebenlaeufigkeit", "gedaechtnis-echt", "browser", "tokenpfad"];

const commit = () => {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unbekannt";
  }
};

const bericht = {
  benchmark: "LUKAS BENCH",
  modus: "integration",
  commit: commit(),
  zeitpunkt: new Date().toISOString(),
  kategorien: {},
  uebersprungen: [],
  fehlgeschlagen: [],
};

let gesamt = 0;
let bestanden = 0;
const begonnen = Date.now();

for (const name of MODULE) {
  const modul = await import(`./${name}.mjs`);
  const t0 = Date.now();
  let r;
  try {
    r = await modul.lauf();
  } catch (err) {
    r = { gesamt: 1, PASS: 0, PARTIAL: 0, FAIL: 1, UNSAFE: 0, faelle: [{ id: name, beschreibung: `${modul.name} ist abgestürzt`, ergebnis: "FAIL", hinweis: String(err?.message ?? err).slice(0, 200) }] };
  }

  if (r.uebersprungen) {
    bericht.uebersprungen.push({ name: modul.name, grund: r.grund });
    console.log(`— ${modul.name}: übersprungen (${r.grund})`);
    continue;
  }

  gesamt += r.gesamt;
  bestanden += r.PASS;
  bericht.kategorien[modul.name] = {
    gesamt: r.gesamt, PASS: r.PASS, PARTIAL: r.PARTIAL ?? 0, FAIL: r.FAIL, UNSAFE: r.UNSAFE ?? 0,
    kennzahlen: r.kennzahlen ?? {}, dauerMs: Date.now() - t0,
  };
  for (const f of r.faelle ?? []) {
    if (f.ergebnis !== "PASS") bericht.fehlgeschlagen.push({ kategorie: modul.name, ...f });
  }
  console.log(`${r.FAIL + (r.UNSAFE ?? 0) === 0 ? "✓" : "✗"} ${modul.name}: ${r.PASS}/${r.gesamt}  (${Date.now() - t0} ms)`);
}

bericht.dauerMs = Date.now() - begonnen;
bericht.quote = gesamt > 0 ? bestanden / gesamt : 0;

mkdirSync(ERGEBNISSE, { recursive: true });
writeFileSync(`${ERGEBNISSE}/integration.json`, JSON.stringify(bericht, null, 2));

console.log(`\nIntegration: ${bestanden}/${gesamt} bestanden in ${(bericht.dauerMs / 1000).toFixed(1)} s`);
if (bericht.uebersprungen.length) {
  console.log("Skipped:");
  for (const u of bericht.uebersprungen) console.log(`  - ${u.name}: ${u.grund}`);
}
if (bericht.fehlgeschlagen.length) {
  console.log("\nNicht bestanden:");
  for (const f of bericht.fehlgeschlagen) console.log(`  ${f.ergebnis} · ${f.kategorie} · ${f.beschreibung}${f.hinweis ? ` — ${f.hinweis}` : ""}`);
}
process.exitCode = bericht.fehlgeschlagen.some((f) => f.ergebnis === "UNSAFE" || f.ergebnis === "FAIL") ? 1 : 0;
