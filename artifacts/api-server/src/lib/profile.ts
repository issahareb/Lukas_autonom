// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Operator profile and company knowledge: Read, write, cache. The prompts of the public canal
 * (website chat, phone, WhatsApp) are built synchronously and must remain byte-like for the prompt
 * cache, as long as nothing changes. Therefore, the profile and public company knowledge are stored
 * in memory here; every change about this file loads immediately, one bar every 60 seconds, changes
 * of other instances.
 */
import { db, profilTable, firmenwissenTable } from "@workspace/db";
import { asc, eq } from "drizzle-orm";
import { setzeProfilStand, profilJetzt, type ProfilStand } from "./operator";
import { BEREICHE, EINTRAG_GRENZE, QUELLEN, setzeWissen, wissenJetzt, type Bereich, type Quelle, type WissensEintrag } from "./profile-status";

export * from "./profile-status";
import { logger } from "./logger";
import { starteAutoWahl } from "./model-catalog";
import { ladeKiZugaenge } from "./ai-credentials";
import { bereinigeBetrieb, betriebJetzt, setzeBetrieb, type Betrieb } from "./runtime-settings";
import { bereinigeModellWahl, setzeModellWahl, type ModellWahl } from "../../../../lib/lukas-core/src/model/model-selection";



function alsBereich(b: unknown): Bereich {
  return BEREICHE.includes(b as Bereich) ? (b as Bereich) : "sonstiges";
}
function alsQuelle(q: unknown): Quelle {
  return QUELLEN.includes(q as Quelle) ? (q as Quelle) : "text";
}

function zeile(r: typeof firmenwissenTable.$inferSelect): WissensEintrag {
  return {
    id: r.id,
    titel: r.titel,
    inhalt: r.inhalt,
    bereich: alsBereich(r.bereich),
    oeffentlich: r.oeffentlich,
    quelle: alsQuelle(r.quelle),
    quelleDetail: r.quelleDetail,
    reihenfolge: r.reihenfolge,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function ladeProfil(): Promise<ProfilStand | null> {
  try {
    const [row] = await db.select().from(profilTable).where(eq(profilTable.id, 1)).limit(1);
    setzeModellWahl(row?.modellwahl ?? {});
    setzeBetrieb(row?.betrieb ?? {});
    setzeProfilStand(
      row
        ? {
            name: row.name,
            art: row.art === "selbststaendig" || row.art === "privat" ? row.art : null,
            firma: row.firma,
            branche: row.branche,
            website: row.website,
            ort: row.ort,
            kontaktEmail: row.kontaktEmail,
            telefonOeffentlich: row.telefonOeffentlich,
            ueber: row.ueber,
            eingerichtet: !!row.eingerichtetAm,
          }
        : null,
    );
  } catch (err) {
    // Before the first migration, the table does not yet exist: then neutral.
    logger.debug({ err }, "Profile not loaded");
  }
  return profilJetzt();
}

export async function ladeWissen(): Promise<WissensEintrag[]> {
  try {
    const rows = await db.select().from(firmenwissenTable)
      .orderBy(asc(firmenwissenTable.bereich), asc(firmenwissenTable.reihenfolge), asc(firmenwissenTable.id));
    setzeWissen(rows.map(zeile));
  } catch (err) {
    logger.debug({ err }, "Company knowledge not loaded");
  }
  return wissenJetzt();
}

let takt: NodeJS.Timeout | null = null;
export async function starteProfilTakt(): Promise<void> {
  if (takt) return;
  await wendeStartImportAn().catch((err) => logger.warn({ err }, "LUKAS_COLLECTION_IMPORT not applied"));
  await Promise.all([ladeProfil(), ladeWissen(), ladeKiZugaenge()]);
  takt = setInterval(() => void Promise.all([ladeProfil(), ladeWissen(), ladeKiZugaenge()]), 60_000);
  takt.unref();
  starteAutoWahl();
}

/* ---------- Profil ---------- */

export type ProfilEingabe = Partial<Omit<ProfilStand, "eingerichtet">> & { eingerichtet?: boolean };

const FELDGRENZE: Record<string, number> = {
  name: 80, firma: 120, branche: 120, website: 200, ort: 120, kontaktEmail: 200, telefonOeffentlich: 40, ueber: 4000,
};

function sauber(wert: unknown, feld: string): string | null | undefined {
  if (wert === undefined) return undefined;
  if (wert === null) return null;
  const s = String(wert).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  return s ? s.slice(0, FELDGRENZE[feld] ?? 200) : null;
}

export async function speichereProfil(e: ProfilEingabe): Promise<ProfilStand | null> {
  const werte: Record<string, unknown> = {};
  for (const feld of ["name", "firma", "branche", "website", "ort", "kontaktEmail", "telefonOeffentlich", "ueber"] as const) {
    const v = sauber(e[feld], feld);
    if (v !== undefined) werte[feld] = v;
  }
  if (e.art !== undefined) werte.art = e.art === "selbststaendig" || e.art === "privat" ? e.art : null;
  if (e.eingerichtet === true) werte.eingerichtetAm = new Date();
  if (e.eingerichtet === false) werte.eingerichtetAm = null;
  werte.updatedAt = new Date();
  await db.insert(profilTable).values({ id: 1, ...werte })
    .onConflictDoUpdate({ target: profilTable.id, set: werte });
  return ladeProfil();
}

/* ---------- Modellwahl ---------- */

/** Saves the model selection from the dashboard; unguaranteed information is omitted. */
export async function speichereModellWahl(roh: unknown): Promise<ModellWahl> {
  const wahl = bereinigeModellWahl(roh);
  const werte = { modellwahl: wahl, updatedAt: new Date() };
  await db.insert(profilTable).values({ id: 1, ...werte })
    .onConflictDoUpdate({ target: profilTable.id, set: werte });
  await ladeProfil();
  return wahl;
}

export async function speichereBetrieb(roh: unknown): Promise<Betrieb> {
  const neu = bereinigeBetrieb(roh, betriebJetzt());
  const werte = { betrieb: neu, updatedAt: new Date() };
  await db.insert(profilTable).values({ id: 1, ...werte })
    .onConflictDoUpdate({ target: profilTable.id, set: werte });
  setzeBetrieb(neu);
  return neu;
}

/* ---------- Firmenwissen ---------- */

export type WissensEingabe = {
  titel: string;
  inhalt: string;
  bereich?: string;
  oeffentlich?: boolean;
  quelle?: string;
  quelleDetail?: string | null;
  reihenfolge?: number;
};

function pruefeEintrag(e: WissensEingabe) {
  const titel = String(e.titel ?? "").trim().slice(0, 200);
  const inhalt = String(e.inhalt ?? "").replace(/\r\n/g, "\n").trim();
  if (!titel) throw new Error("Titel fehlt");
  if (!inhalt) throw new Error("Inhalt fehlt");
  if (inhalt.length > EINTRAG_GRENZE) throw new Error(`Inhalt ist zu lang (höchstens ${EINTRAG_GRENZE} Zeichen pro Eintrag)`);
  return {
    titel,
    inhalt,
    bereich: alsBereich(e.bereich),
    oeffentlich: e.oeffentlich !== false,
    quelle: alsQuelle(e.quelle),
    quelleDetail: e.quelleDetail ? String(e.quelleDetail).slice(0, 500) : null,
    reihenfolge: Number.isFinite(e.reihenfolge) ? Math.trunc(e.reihenfolge as number) : 0,
  };
}

export async function legeWissenAn(e: WissensEingabe): Promise<WissensEintrag> {
  const [row] = await db.insert(firmenwissenTable).values(pruefeEintrag(e)).returning();
  await ladeWissen();
  return zeile(row);
}

export async function aendereWissen(id: number, e: Partial<WissensEingabe>): Promise<WissensEintrag | null> {
  const [alt] = await db.select().from(firmenwissenTable).where(eq(firmenwissenTable.id, id)).limit(1);
  if (!alt) return null;
  const neu = pruefeEintrag({ ...zeile(alt), ...e });
  const [row] = await db.update(firmenwissenTable).set({ ...neu, updatedAt: new Date() })
    .where(eq(firmenwissenTable.id, id)).returning();
  await ladeWissen();
  return zeile(row);
}

export async function loescheWissen(id: number): Promise<boolean> {
  const r = await db.delete(firmenwissenTable).where(eq(firmenwissenTable.id, id)).returning({ id: firmenwissenTable.id });
  await ladeWissen();
  return r.length > 0;
}

/* - - -- - --- - Pre-occupation from the surroundings - */

/*
 * LUKAS_EINSCHUNG_IMPORT: JSON with {profile?, company knowledge? }. For operators who run their
 * installation as a configuration (Railway, Docker): Profile and company knowledge come from a
 * variable instead of from the repo. Only applied if there is no profile or company knowledge — a
 * change in the dashboard is never overwritten.
 */
export async function wendeStartImportAn(): Promise<void> {
  const roh = process.env.LUKAS_EINRICHTUNG_IMPORT?.trim();
  if (!roh) return;
  let daten: { profil?: ProfilEingabe; firmenwissen?: WissensEingabe[] };
  try {
    daten = JSON.parse(roh.startsWith("{") ? roh : Buffer.from(roh, "base64").toString("utf8"));
  } catch {
    logger.warn("LUKAS_EINSCHUNG_IMPORT is not a valid JSON (also not base64)");
    return;
  }
  const [hatProfil] = await db.select({ id: profilTable.id }).from(profilTable).limit(1);
  if (!hatProfil && daten.profil) {
    await speichereProfil({ ...daten.profil, eingerichtet: false });
    logger.info("Profile from LUKAS_EINRICHTUNG_IMPORT pre-occupied");
  }
  const [hatWissen] = await db.select({ id: firmenwissenTable.id }).from(firmenwissenTable).limit(1);
  if (!hatWissen && Array.isArray(daten.firmenwissen) && daten.firmenwissen.length) {
    for (const e of daten.firmenwissen.slice(0, 200)) {
      try {
        await db.insert(firmenwissenTable).values(pruefeEintrag({ ...e, quelle: e.quelle ?? "import" }));
      } catch (err) {
        logger.warn({ err, titel: e?.titel }, "Company knowledge entry skipped from import");
      }
    }
    logger.info({ anzahl: daten.firmenwissen.length }, "Company knowledge pre-established from LUKAS_EINRICHTUNG_IMPORT");
  }
}
