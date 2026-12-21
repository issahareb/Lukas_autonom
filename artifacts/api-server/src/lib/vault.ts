// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libVaultMessages as localizedCopy } from "../locales/de";
/*
 * Lock and unlock — for secrets that are dormant. WHY OCCASIC. A password that is in plain text in
 * Postgres is also in the next backup, in the trigger for a troubleshooting and in every tool that
 * someone has hanged on the database. It's not "in the database" anymore, but in five places, three
 * of which you've forgotten. WHY GCM AND NOT CBC. Not because of the speed: GCM notices when someone
 * has turned on the cryptotext, and throws. With CBC, you can claim that Muell is returned — who is
 * then typed as a password into a third-party registration form. A wrong password is a failed login
 * attempt; five of them are a blocked account. WHY OWN IV EVERY VALUE. Twice the same password under
 * the same key, twice the same cryptotext. You would know without any key that the operator uses the
 * same password for two services — and that's exactly the information that carries a break from one
 * account to the next. Never a backlash on plain text, never a silent "then just unclosed", a
 * lock-up that shuts itself off in the absence of configuration is not a label.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const ALGO = "aes-256-gcm";

/*
 * A fixed salt for derivation. Salt against Rainbow Tables is needed if many secrets are stored
 * using the same procedure, where ONE key is derived ONCE from a value that only operator knows. And
 * then a flawed salt would have to lie somewhere and migrate — more moving parts for no profit.
 */
const SALT = "lukas-tresor-v1";

let cached: Buffer | null = null;
let offValue: string | null = null;

/**
 * Two shapes are assumed: 32 bytes as hex or base64 are used directly, everything else is considered
 * passphrase and is derived with scrypt. The reason for the second form is simple: Operator will
 * type in a passphrase, not 64 witch characters — and a passphrace that is rejected will cause
 * someone to fumble "secret 123" as a hex.
 */
function keyForAgent(): Buffer {
  const raw = process.env.LUKAS_TRESOR_SCHLUESSEL?.trim();
  if (!raw) {
    throw new Error(
      localizedCopy.keyForAgentLukasTresorSchluesselNotSet +
        localizedCopy.keyForAgentSetLongRandomPassphraseServer,
    );
  }
  if (raw.length < 16) {
    throw new Error(localizedCopy.keyForAgentLukasTresorSchluesselTooShort);
  }
  if (cached && offValue === raw) return cached;

  let key: Buffer;
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    key = Buffer.from(raw, "hex");
  } else {
    const b64 = Buffer.from(raw, "base64");
    key = b64.length === 32 ? b64 : scryptSync(raw, SALT, 32);
  }

  cached = key;
  offValue = raw;
  return key;
}

/** Whether it can be encrypted at all — for the surface, not as a gate. */
export function vaultReady(): boolean {
  try {
    keyForAgent();
    return true;
  } catch {
    return false;
  }
}

export function encrypt(plainText: string): string {
  const iv = randomBytes(12); // 96 bits — the length foreseen for GCM.
  const c = createCipheriv(ALGO, keyForAgent(), iv);
  const data = Buffer.concat([c.update(plainText, "utf8"), c.final()]);
  return [
    iv.toString("base64url"),
    c.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(":");
}

/**
 * Back to plain text — or an error. Never in between. The error text deliberately doesn't mention a
 * field, a session, or any part of the value: it ends up in logs, and a log is not a safe.
 */
export function decrypt(saved: string): string {
  const parts = saved.split(":");
  if (parts.length !== 3) throw new Error(localizedCopy.decryptStoredValueDoesNotHave);
  const [ivB64, tagB64, dataB64] = parts;

  const d = createDecipheriv(ALGO, keyForAgent(), Buffer.from(ivB64, "base64url"));
  d.setAuthTag(Buffer.from(tagB64, "base64url"));
  // final() throws if the key is wrong OR someone has turned the cryptotext, both fail, not Muell
  // deliver.
  return Buffer.concat([d.update(Buffer.from(dataB64, "base64url")), d.final()]).toString("utf8");
}

// Preserve the existing module API for consumers.
export { vaultReady as tresorBereit };
export { encrypt as verschluessele };
export { decrypt as entschluessele };
