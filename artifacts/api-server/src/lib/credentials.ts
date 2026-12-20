// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libCredentialsMessages as localizedCopy } from "../locales/de";
/*
 * The core is asymmetry, and that's the whole point of it: something comes IN through the dashboard
 * — operator only, writing only. HEREFORE it comes exclusively into the browser container, as an
 * environment variable, at the moment of logging in. There is no third way. No tool from Lukas reads
 * here, no route returns a value, no view shows it. If you have the API token, you can TAKE PLACE
 * and READ PLACE — but not read it out. That's the difference between "Lukas has access to my
 * accounts" and "whoever takes over Lukas has my passwords." If you have already set
 * LUKAS_WEB_X_USER, you should not have to rebuild anything. The database has priority: it is the
 * place where you can change something without re-deploying.
 */
import { db } from "@workspace/db";
import { zugaenge as credentials, type Zugang as Access } from "@workspace/db";
import { and, asc, eq } from "drizzle-orm";
import { entschluessele as decrypt, verschluessele as encrypt } from "./vault";
import { logger } from "./logger";

/** What a field name may look like: that which is also suitable as {{Place Holder}}. */
const FIELD_MUSTER = /^[A-Z][A-Z0-9_]{0,31}$/;

function normalizeSession(raw: string): string {
  return String(raw ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60);
}

type AccessOverview = {
  sitzung: string;
  feld: string;
  notiz: string;
  zuletztBenutzt: string | null;
  createdAt: string;
};

/**
 * What there is — NEVER what it says. This feature is the one that you accidentally break when you
 * expand: a `...row` when you assemble, and the cryptotext is in the API response. Therefore, the
 * fields are listed individually instead of spread out, and therefore it has its own test.
 */
async function listCredentials(): Promise<AccessOverview[]> {
  const rows = await db.select().from(credentials).orderBy(asc(credentials.sitzung), asc(credentials.feld));
  return rows.map((r) => ({
    sitzung: r.sitzung,
    feld: r.feld,
    notiz: r.notiz,
    zuletztBenutzt: r.zuletztBenutzt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

async function setAccess(opts: {
  sitzung: string;
  feld: string;
  wert: string;
  notiz?: string;
}): Promise<AccessOverview> {
  const session = normalizeSession(opts.sitzung);
  const field = String(opts.feld ?? "").trim().toUpperCase();
  const value = String(opts.wert ?? "");

  if (!session) throw new Error(localizedCopy.setAccessWithoutNameMeetingNoOne);
  if (!FIELD_MUSTER.test(field)) {
    throw new Error(
      localizedCopy.setAccessNotFieldName(`${field}`) +
        localizedCopy.setAccessExactlyWhatWorksPlatzhalter,
    );
  }
  if (!value) throw new Error(localizedCopy.setAccessEmptyValueNotAccess);
  /*
   * Fail closed — ONE place. Here was a separate guard who checks in advance if there is a key. He
   * was superfluous: lockessele() ejects itself, and this with the more precise reason ("not set"
   * versus "too short" - two completely different handles). Two guards for the same thing are not a
   * double security, but a place where later someone touches the wrong one and thinks the other is
   * already catching it. The counter-test showed exactly that: taking out the pre-guard changed
   * nothing. So there's no way around the lockup — not because somebody's asking here, but because
   * without it, storing doesn't create value.
   */
  const secret = encrypt(value);
  const now = new Date();

  const [row] = await db
    .insert(credentials)
    .values({ sitzung: session, feld: field, geheim: secret, notiz: opts.notiz?.trim() ?? "" })
    .onConflictDoUpdate({
      target: [credentials.sitzung, credentials.feld],
      set: { geheim: secret, notiz: opts.notiz?.trim() ?? "", updatedAt: now },
    })
    .returning();

  // Intentionally without value and without cryptotext: this lands in the protocol.
  logger.info({ sitzung: session, feld: field }, "Access provided");

  return {
    sitzung: row.sitzung,
    feld: row.feld,
    notiz: row.notiz,
    zuletztBenutzt: row.zuletztBenutzt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function deleteAccess(session: string, field: string): Promise<boolean> {
  const rows = await db
    .delete(credentials)
    .where(
      and(
        eq(credentials.sitzung, normalizeSession(session)),
        eq(credentials.feld, String(field ?? "").trim().toUpperCase()),
      ),
    )
    .returning();
  if (rows.length > 0) logger.info({ sitzung: session, feld: field }, "Access deleted");
  return rows.length > 0;
}

/*
 * The only way to go outside. Called exclusively by browser_do just before the container starts. The
 * result goes there as an environment variable and never comes back to a model call. A value that
 * cannot be unlocked is passed through instead of UEBERGANGEN: after a key change, Muell is usually
 * in the registration form, and five failed attempts block an account.
 */
async function accessFor(session: string): Promise<Record<string, string>> {
  const name = normalizeSession(session);
  const valuesValue: Record<string, string> = {};

  // Environment — the old way, remains valid.
  const key = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const users = process.env[`LUKAS_WEB_${key}_USER`]?.trim();
  const password = process.env[`LUKAS_WEB_${key}_PASS`]?.trim();
  if (users) valuesValue.BENUTZER = users;
  if (password) valuesValue.PASSWORT = password;

  // Database — has priority because it can be changed without deployment.
  let rows: Access[] = [];
  try {
    rows = await db.select().from(credentials).where(eq(credentials.sitzung, name));
  } catch (err) {
    logger.warn({ err, sitzung: name }, "Accesses not legible — only surroundings");
    return valuesValue;
  }

  const used: string[] = [];
  for (const r of rows) {
    try {
      valuesValue[r.feld] = decrypt(r.geheim);
      used.push(r.feld);
    } catch (err) {
      logger.warn({ sitzung: name, feld: r.feld }, "Access not decryptable — passed over");
    }
  }

  if (used.length > 0) {
    await db
      .update(credentials)
      .set({ zuletztBenutzt: new Date() })
      .where(eq(credentials.sitzung, name))
      .catch(() => {});
  }

  return valuesValue;
}

/**
 * What fields there are for a session — the names, never the values. The fact that Lukas gets an
 * honest answer instead of guessing: "for higgsfield, USERS and PASSWORT are ready" is something
 * other than a failed registration attempt, which he has to explain to himself.
 */
async function availableFields(session: string): Promise<string[]> {
  return Object.keys(await accessFor(session)).sort();
}

// Preserve the existing module API for consumers.
export { normalizeSession as normalisiereSitzung };
export type { AccessOverview as ZugangsUebersicht };
export { listCredentials as listeZugaenge };
export { setAccess as setzeZugang };
export { deleteAccess as loescheZugang };
export { accessFor as zugangFuer };
export { availableFields as verfuegbareFelder };
