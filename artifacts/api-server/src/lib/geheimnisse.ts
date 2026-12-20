// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The two secrets that Lukas doesn't run well without — when the operator does not set them, they
 * are generated on the first boot. LUKAS_API_TOKEN protects the private API (dashboard login).
 * LUKAS&TRESOR_SCHLUESSEL encrypts stored AI keys.WHY. If you start Lukas by Docker, Installer,
 * Deploy button or desktop program, you should not have to invent random values. A variable that you
 * have to think up yourself ends up as "secret123". Only in LUKAS_DATEN_DIR (a permanent directory:
 * Docker volume, desktop data folder).Without this directory, NOTHING is generated: a key in a
 * volatile container would be gone at the next deploy — and with it any stored AI key. Then the old
 * behavior (private API closed, vault closed) continues, with clear message. This module must be
 * imported as ERSTES in index.ts: ESM evaluates imports in turn, and other modules are allowed to
 * read process.env when loading.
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
        // 32 bytes base64url: the safe takes this as a passphrase (scrypt), the token is long enough
        // not to be advised.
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
