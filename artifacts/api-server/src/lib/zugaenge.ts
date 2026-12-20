// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
import { zugaenge, type Zugang } from "@workspace/db";
import { and, asc, eq } from "drizzle-orm";
import { entschluessele, verschluessele } from "./tresor";
import { logger } from "./logger";

/** What a field name may look like: that which is also suitable as {{Place Holder}}. */
const FELD_MUSTER = /^[A-Z][A-Z0-9_]{0,31}$/;

export function normalisiereSitzung(roh: string): string {
  return String(roh ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60);
}

export type ZugangsUebersicht = {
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
export async function listeZugaenge(): Promise<ZugangsUebersicht[]> {
  const rows = await db.select().from(zugaenge).orderBy(asc(zugaenge.sitzung), asc(zugaenge.feld));
  return rows.map((r) => ({
    sitzung: r.sitzung,
    feld: r.feld,
    notiz: r.notiz,
    zuletztBenutzt: r.zuletztBenutzt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function setzeZugang(opts: {
  sitzung: string;
  feld: string;
  wert: string;
  notiz?: string;
}): Promise<ZugangsUebersicht> {
  const sitzung = normalisiereSitzung(opts.sitzung);
  const feld = String(opts.feld ?? "").trim().toUpperCase();
  const wert = String(opts.wert ?? "");

  if (!sitzung) throw new Error("Ohne Sitzungsnamen weiß niemand, wofür der Zugang gilt.");
  if (!FELD_MUSTER.test(feld)) {
    throw new Error(
      `"${feld}" taugt nicht als Feldname. Erlaubt sind Großbuchstaben, Ziffern und _ — ` +
        `genau das, was auch als {{PLATZHALTER}} funktioniert.`,
    );
  }
  if (!wert) throw new Error("Ein leerer Wert ist kein Zugang.");
  /*
   * Fail closed — ONE place. Here was a separate guard who checks in advance if there is a key. He
   * was superfluous: lockessele() ejects itself, and this with the more precise reason ("not set"
   * versus "too short" - two completely different handles). Two guards for the same thing are not a
   * double security, but a place where later someone touches the wrong one and thinks the other is
   * already catching it. The counter-test showed exactly that: taking out the pre-guard changed
   * nothing. So there's no way around the lockup — not because somebody's asking here, but because
   * without it, storing doesn't create value.
   */
  const geheim = verschluessele(wert);
  const jetzt = new Date();

  const [row] = await db
    .insert(zugaenge)
    .values({ sitzung, feld, geheim, notiz: opts.notiz?.trim() ?? "" })
    .onConflictDoUpdate({
      target: [zugaenge.sitzung, zugaenge.feld],
      set: { geheim, notiz: opts.notiz?.trim() ?? "", updatedAt: jetzt },
    })
    .returning();

  // Intentionally without value and without cryptotext: this lands in the protocol.
  logger.info({ sitzung, feld }, "Access provided");

  return {
    sitzung: row.sitzung,
    feld: row.feld,
    notiz: row.notiz,
    zuletztBenutzt: row.zuletztBenutzt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function loescheZugang(sitzung: string, feld: string): Promise<boolean> {
  const rows = await db
    .delete(zugaenge)
    .where(
      and(
        eq(zugaenge.sitzung, normalisiereSitzung(sitzung)),
        eq(zugaenge.feld, String(feld ?? "").trim().toUpperCase()),
      ),
    )
    .returning();
  if (rows.length > 0) logger.info({ sitzung, feld }, "Access deleted");
  return rows.length > 0;
}

/*
 * The only way to go outside. Called exclusively by browser_do just before the container starts. The
 * result goes there as an environment variable and never comes back to a model call. A value that
 * cannot be unlocked is passed through instead of UEBERGANGEN: after a key change, Muell is usually
 * in the registration form, and five failed attempts block an account.
 */
export async function zugangFuer(sitzung: string): Promise<Record<string, string>> {
  const name = normalisiereSitzung(sitzung);
  const werte: Record<string, string> = {};

  // Environment — the old way, remains valid.
  const schluessel = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const benutzer = process.env[`LUKAS_WEB_${schluessel}_USER`]?.trim();
  const passwort = process.env[`LUKAS_WEB_${schluessel}_PASS`]?.trim();
  if (benutzer) werte.BENUTZER = benutzer;
  if (passwort) werte.PASSWORT = passwort;

  // Database — has priority because it can be changed without deployment.
  let rows: Zugang[] = [];
  try {
    rows = await db.select().from(zugaenge).where(eq(zugaenge.sitzung, name));
  } catch (err) {
    logger.warn({ err, sitzung: name }, "Accesses not legible — only surroundings");
    return werte;
  }

  const benutzt: string[] = [];
  for (const r of rows) {
    try {
      werte[r.feld] = entschluessele(r.geheim);
      benutzt.push(r.feld);
    } catch (err) {
      logger.warn({ sitzung: name, feld: r.feld }, "Access not decryptable — passed over");
    }
  }

  if (benutzt.length > 0) {
    await db
      .update(zugaenge)
      .set({ zuletztBenutzt: new Date() })
      .where(eq(zugaenge.sitzung, name))
      .catch(() => {});
  }

  return werte;
}

/**
 * What fields there are for a session — the names, never the values. The fact that Lukas gets an
 * honest answer instead of guessing: "for higgsfield, USERS and PASSWORT are ready" is something
 * other than a failed registration attempt, which he has to explain to himself.
 */
export async function verfuegbareFelder(sitzung: string): Promise<string[]> {
  return Object.keys(await zugangFuer(sitzung)).sort();
}
