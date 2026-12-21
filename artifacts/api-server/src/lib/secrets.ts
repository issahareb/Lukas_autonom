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

export const SECRET_FILE = "geheimnisse.json";

type Secrets = { LUKAS_API_TOKEN?: string; LUKAS_TRESOR_SCHLUESSEL?: string };

export type SecretStatus = {
  verzeichnis: string | null;
  erzeugt: string[];
  geladen: string[];
  fehler?: string;
};

function random(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}

export function loadOrCreateSecrets(env: NodeJS.ProcessEnv = process.env): SecretStatus {
  const directory = env.LUKAS_DATEN_DIR?.trim() || null;
  const status: SecretStatus = { verzeichnis: directory, erzeugt: [], geladen: [] };
  const missing = (["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL"] as const).filter((k) => !env[k]?.trim());
  if (!directory || missing.length === 0) return status;

  const file = path.join(directory, SECRET_FILE);
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    let saved: Secrets = {};
    if (fs.existsSync(file)) {
      saved = JSON.parse(fs.readFileSync(file, "utf8")) as Secrets;
    }
    let changed = false;
    for (const k of missing) {
      const existing = typeof saved[k] === "string" && saved[k]!.length >= 16;
      if (existing) {
        status.geladen.push(k);
      } else {
        // 32 bytes base64url: the safe takes this as a passphrase (scrypt), the token is long enough
        // not to be advised.
        saved[k] = random(32);
        status.erzeugt.push(k);
        changed = true;
      }
      env[k] = saved[k];
    }
    if (changed) {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(saved, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(tmp, file);
    }
  } catch (e) {
    status.fehler = e instanceof Error ? e.message : String(e);
  }
  return status;
}

export const secretStatus: SecretStatus = loadOrCreateSecrets();

// Preserve the existing module API for consumers.
export { SECRET_FILE as GEHEIMNIS_DATEI };
export type { SecretStatus as GeheimnisStand };
export { loadOrCreateSecrets as ladeOderErzeugeGeheimnisse };
export { secretStatus as geheimnisStand };
