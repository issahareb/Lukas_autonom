// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Huelle um esbuild, eingesetzt von abdeckung-preload.mjs. Die Pruefungen
 * buendeln den Servercode mit esbuild in Wegwerfdateien und loeschen sie am
 * Ende. Fuer die Abdeckung braucht es beides: eine Sourcemap, die auf
 * src/... zeigt, und die Datei selbst, wenn c8 spaeter auswertet.
 *
 * Deshalb wird esbuild.build umwickelt: Sourcemap inline erzwingen, das
 * Ergebnis sofort kopieren und die Quellpfade darin absolut machen (relativ
 * zum Wegwerfordner waeren sie nach dem Kopieren falsch).
 */
import * as echt from "esbuild";
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";

export * from "esbuild";
export default echt.default ?? echt;

const ablage = process.env.LUKAS_ABDECKUNG_ABLAGE;
if (ablage) mkdirSync(ablage, { recursive: true });

export async function build(opts) {
  if (!ablage) return echt.build(opts);
  const ergebnis = await echt.build({ ...opts, sourcemap: "inline", sourcesContent: false, metafile: true });
  // outfile und outdir gleichermassen: das Metafile nennt jede geschriebene Datei.
  const basis = opts.absWorkingDir ?? process.cwd();
  for (const ausgabe of Object.keys(ergebnis.metafile?.outputs ?? {})) {
    const datei = resolve(basis, ausgabe);
    if (/\.(m?js|cjs)$/.test(datei) && existsSync(datei)) sichern(datei);
  }
  return ergebnis;
}

let zaehler = 0;
function sichern(datei) {
  const ziel = join(ablage, `${process.pid}-${zaehler++}-${basename(datei)}`);
  copyFileSync(datei, ziel);
  const text = readFileSync(ziel, "utf8");
  const marke = "//# sourceMappingURL=data:application/json;base64,";
  const i = text.lastIndexOf(marke);
  if (i >= 0) {
    const karte = JSON.parse(Buffer.from(text.slice(i + marke.length).trim(), "base64").toString("utf8"));
    karte.sources = karte.sources.map((s) => resolve(dirname(datei), s));
    delete karte.sourceRoot;
    writeFileSync(ziel, text.slice(0, i) + marke + Buffer.from(JSON.stringify(karte)).toString("base64") + "\n");
  }
  appendFileSync(join(ablage, "zuordnung.jsonl"), JSON.stringify({ von: datei, nach: ziel }) + "\n");
}
