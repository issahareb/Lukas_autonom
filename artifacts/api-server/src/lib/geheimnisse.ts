// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Die zwei Geheimnisse, ohne die Lukas nicht sinnvoll läuft — beim ersten
 * Start selbst erzeugt, wenn der Betreiber sie nicht setzt.
 *
 *   LUKAS_API_TOKEN          schützt die private API (Dashboard-Login).
 *   LUKAS_TRESOR_SCHLUESSEL  verschlüsselt gespeicherte KI-Schlüssel.
 *
 * WARUM. Wer Lukas per Docker, Installer, Deploy-Knopf oder Desktop-Programm
 * startet, soll keine Zufallswerte erfinden müssen. Eine Variable, die man
 * selbst ausdenken muss, endet als "geheim123".
 *
 * WO. Nur in LUKAS_DATEN_DIR (ein dauerhaftes Verzeichnis: Docker-Volume,
 * Desktop-Datenordner). Ohne dieses Verzeichnis wird NICHTS erzeugt: ein
 * Schlüssel in einem flüchtigen Container wäre beim nächsten Deploy weg — und
 * mit ihm jeder gespeicherte KI-Schlüssel. Dann gilt weiter das alte Verhalten
 * (private API geschlossen, Tresor aus), mit klarer Meldung.
 *
 * Gesetzte Umgebungsvariablen gewinnen immer. Werte werden nie geloggt.
 *
 * Dieses Modul muss als ERSTES in index.ts importiert werden: ESM wertet
 * Importe der Reihe nach aus, und andere Module dürfen process.env beim Laden
 * lesen.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const GEHEIMNIS_DATEI = "geheimnisse.json";

type Geheimnisse = { LUKAS_API_TOKEN?: string; LUKAS_TRESOR_SCHLUESSEL?: string };

export type GeheimnisStand = {
  verzeichnis: string | null;
  erzeugt: string[];
  geladen: string[];
  fehler?: string;
};

function zufall(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}

export function ladeOderErzeugeGeheimnisse(env: NodeJS.ProcessEnv = process.env): GeheimnisStand {
  const verzeichnis = env.LUKAS_DATEN_DIR?.trim() || null;
  const stand: GeheimnisStand = { verzeichnis, erzeugt: [], geladen: [] };
  const fehlend = (["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL"] as const).filter((k) => !env[k]?.trim());
  if (!verzeichnis || fehlend.length === 0) return stand;

  const datei = path.join(verzeichnis, GEHEIMNIS_DATEI);
  try {
    fs.mkdirSync(verzeichnis, { recursive: true, mode: 0o700 });
    let gespeichert: Geheimnisse = {};
    if (fs.existsSync(datei)) {
      gespeichert = JSON.parse(fs.readFileSync(datei, "utf8")) as Geheimnisse;
    }
    let geaendert = false;
    for (const k of fehlend) {
      const vorhanden = typeof gespeichert[k] === "string" && gespeichert[k]!.length >= 16;
      if (vorhanden) {
        stand.geladen.push(k);
      } else {
        // 32 Bytes base64url: der Tresor nimmt das als Passphrase (scrypt),
        // der Token ist lang genug, um nicht geraten zu werden.
        gespeichert[k] = zufall(32);
        stand.erzeugt.push(k);
        geaendert = true;
      }
      env[k] = gespeichert[k];
    }
    if (geaendert) {
      const tmp = `${datei}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(gespeichert, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(tmp, datei);
    }
  } catch (e) {
    stand.fehler = e instanceof Error ? e.message : String(e);
  }
  return stand;
}

export const geheimnisStand: GeheimnisStand = ladeOderErzeugeGeheimnisse();
