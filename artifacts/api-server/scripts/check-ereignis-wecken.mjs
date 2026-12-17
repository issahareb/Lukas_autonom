// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Ereignis-Wecken ohne Aufsicht.
 *
 * Neues Ziel, erteilte Freigabe, beantwortete Rueckfrage → DB-Trigger → NOTIFY.
 * Frueher hoerte nur der Aufsichtsmodus (LUKAS_SUPERVISION) darauf; ohne ihn
 * wartete Lukas bis zum naechsten Herzschlag (Standard 4,5 h). Geprueft wird:
 *  - mit nurWecken laeuft der Lauf auch ohne Aufsicht, aber KEINE Pruefung
 *  - ohne nurWecken und ohne Aufsicht bleibt alles still (altes Verhalten)
 *  - eine Pause oder ein Not-Stopp haelt auch das Wecken an
 *  - scheitert der Lauf / ist die Sperre belegt, bleibt das Wecken offen
 *  - der Wecker selbst ist gedrosselt (5 Minuten) und ohne Token
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".wecken-check-"));
const stubs = {
  "@workspace/db": `export const pool = { query: (...a) => globalThis.__w.query(...a), connect: async () => globalThis.__w.connect() };`,
  "./supervision": `export const reviewSchema = ""; export const category = () => "x"; export const checkDraft = async () => ({});
    export const learned = async () => ""; export const pickReviewer = () => null; export const remember = async () => {};`,
  "./tagesbudget": `export const budgetTor = async () => ({ weiter: true });`,
  "./logger": `export const logger = { info() {}, warn() {}, error() {} };`,
  "./notstopp-zustand": `export const selbststartGesperrt = () => globalThis.__w.gesperrt;`,
};
try {
  await build({
    entryPoints: [join(process.cwd(), "src/lib/autonomy-review.ts")],
    outfile: join(dir, "b.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
    plugins: [{ name: "attrappen", setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => (a.path in stubs ? { path: a.path, namespace: "attrappe" } : undefined));
      b.onLoad({ filter: /.*/, namespace: "attrappe" }, (a) => ({ contents: stubs[a.path], loader: "js" }));
    } }],
  });

  const w = (globalThis.__w = { sql: [], wachPending: true, gesperrt: false, notify: null });
  w.query = async (sql) => {
    w.sql.push(String(sql).trim().split(/\s+/).slice(0, 3).join(" "));
    if (/UPDATE lukas_wake SET pending=false/.test(sql)) {
      const an = w.wachPending; w.wachPending = false; return { rowCount: an ? 1 : 0, rows: [] };
    }
    if (/UPDATE lukas_wake SET pending=true/.test(sql)) { w.wachPending = true; return { rowCount: 1, rows: [] }; }
    return { rowCount: 0, rows: [] };
  };
  w.connect = async () => ({
    query: async (sql) => { w.sql.push(String(sql).trim().split(/\s+/).slice(0, 2).join(" ")); return { rows: [] }; },
    release() {}, on(ev, f) { if (ev === "notification") w.notify = f; },
  });

  const m = await import(pathToFileURL(join(dir, "b.mjs")));
  let n = 0;
  const ok = (bed, text) => { assert.ok(bed, text); n++; console.log("  OK", text); };
  const warte = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  delete process.env.LUKAS_SUPERVISION; delete process.env.LUKAS_BACKGROUND_PAUSED; delete process.env.LUKAS_GOAL_EVENTS_ONLY;

  // 1. ohne Aufsicht, ohne nurWecken: still
  let laeufe = 0;
  let stop = m.startReviews(async () => { laeufe++; return true; });
  await warte();
  ok(laeufe === 0 && !w.sql.some((s) => s.startsWith("UPDATE lukas_wake")), "Ohne Aufsicht und ohne nurWecken: kein Lauf, kein Weckabruf (altes Verhalten)");
  stop();

  // 2. ohne Aufsicht, mit nurWecken: Lauf, aber keine Pruefung
  w.sql.length = 0; w.wachPending = true; laeufe = 0;
  stop = m.startReviews(async () => { laeufe++; return true; }, { nurWecken: true });
  await warte();
  ok(laeufe === 1, "Ohne Aufsicht mit nurWecken: ein anstehendes Ereignis startet genau einen Lauf");
  ok(!w.sql.some((s) => /lukas_review_queue/.test(s)) && !w.sql.some((s) => s.startsWith("WITH")), "Ohne Aufsicht wird keine Pruefwarteschlange angefasst");
  ok(w.sql.some((s) => s.startsWith("LISTEN lukas_autonomy")), "Hoert auf NOTIFY lukas_autonomy");

  // 3. NOTIFY weckt erneut (nach kurzer Buendelung)
  w.wachPending = true;
  w.notify?.();
  await new Promise((r) => setTimeout(r, 5800));
  ok(laeufe === 2, "Ein neues Ereignis (NOTIFY) weckt nach wenigen Sekunden erneut");

  // 4. Sperre belegt → Wecken bleibt offen
  stop();
  w.wachPending = true; laeufe = 0;
  stop = m.startReviews(async () => { laeufe++; return false; }, { nurWecken: true });
  await warte();
  ok(laeufe === 1 && w.wachPending === true, "Ist die Sperre belegt (Lauf gab false), bleibt das Ereignis fuer den naechsten Abruf offen");
  stop();

  // 5. Pause und Not-Stopp halten auch das Wecken an
  for (const [art, an, aus] of [
    ["Pause", () => { process.env.LUKAS_BACKGROUND_PAUSED = "true"; }, () => { delete process.env.LUKAS_BACKGROUND_PAUSED; }],
    ["Not-Stopp", () => { w.gesperrt = true; }, () => { w.gesperrt = false; }],
  ]) {
    an(); w.wachPending = true; laeufe = 0; w.sql.length = 0;
    stop = m.startReviews(async () => { laeufe++; return true; }, { nurWecken: true });
    await warte();
    ok(laeufe === 0 && w.wachPending, `${art}: kein Lauf, das Ereignis bleibt liegen`);
    stop(); aus();
  }

  // 6. Drosselung und Trigger stehen im Schema
  const quelle = readFileSync("src/lib/autonomy-review.ts", "utf8");
  ok(/next_at=now\(\)\+interval '5 minutes'/.test(quelle), "Hoechstens ein Weckstart alle 5 Minuten");
  ok(/lukas_goal_wake[\s\S]*lukas_approval_wake[\s\S]*lukas_reply_wake/.test(quelle), "Trigger fuer Ziele, Freigaben und Antworten sind angelegt");
  const autonomie = readFileSync("src/lib/autonomy.ts", "utf8");
  ok(/startReviews\([\s\S]{0,200}\{ nurWecken: true \}\)/.test(autonomie), "startAutonomy startet den Wecker auch ohne Aufsicht");

  console.log(`OK — Ereignis-Wecken: ${n} Pruefungen; Ziele, Freigaben und Antworten wecken Lukas ohne auf den Herzschlag zu warten.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
  delete globalThis.__w;
}
process.exit(0);
