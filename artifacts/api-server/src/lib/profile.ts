// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libProfileMessages as localizedCopy } from "../locales/de";
/*
 * Operator profile and company knowledge: Read, write, cache. The prompts of the public canal
 * (website chat, phone, WhatsApp) are built synchronously and must remain byte-like for the prompt
 * cache, as long as nothing changes. Therefore, the profile and public company knowledge are stored
 * in memory here; every change about this file loads immediately, one bar every 60 seconds, changes
 * of other instances.
 */
import { db, profilTable as profileTable, firmenwissenTable as companyKnowledgeTable } from "@workspace/db";
import { asc, eq } from "drizzle-orm";
import { setzeProfilStand as setProfileStand, profilJetzt as profileNow, type ProfilStand as ProfileStand } from "./operator";
import { BEREICHE as AREAS, EINTRAG_GRENZE as ENTRY_LIMIT, QUELLEN as SOURCES, setzeWissen as setKnowledge, wissenJetzt as knowledgeNow, type Bereich as Area, type Quelle as Source, type WissensEintrag as KnowledgeEntry } from "./profile-status";

export * from "./profile-status";
import { logger } from "./logger";
import { starteAutoWahl as startAutoChoice } from "./model-catalog";
import { ladeKiZugaenge as loadAiCredentials } from "./ai-credentials";
import { bereinigeBetrieb as cleanRuntime, betriebJetzt as runtimeNow, setzeBetrieb as setRuntime, type Betrieb as Runtime } from "./runtime-settings";
import { bereinigeModellWahl as cleanModelChoice, setzeModellWahl as setModelChoice, type ModellWahl as ModelChoice } from "../../../../lib/lukas-core/src/model/model-selection";



function alsArea(b: unknown): Area {
  return AREAS.includes(b as Area) ? (b as Area) : "sonstiges";
}
function alsSource(q: unknown): Source {
  return SOURCES.includes(q as Source) ? (q as Source) : "text";
}

function line(r: typeof companyKnowledgeTable.$inferSelect): KnowledgeEntry {
  return {
    id: r.id,
    titel: r.titel,
    inhalt: r.inhalt,
    bereich: alsArea(r.bereich),
    oeffentlich: r.oeffentlich,
    quelle: alsSource(r.quelle),
    quelleDetail: r.quelleDetail,
    reihenfolge: r.reihenfolge,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

async function loadProfile(): Promise<ProfileStand | null> {
  try {
    const [row] = await db.select().from(profileTable).where(eq(profileTable.id, 1)).limit(1);
    setModelChoice(row?.modellwahl ?? {});
    setRuntime(row?.betrieb ?? {});
    setProfileStand(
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
  return profileNow();
}

async function loadKnowledge(): Promise<KnowledgeEntry[]> {
  try {
    const rows = await db.select().from(companyKnowledgeTable)
      .orderBy(asc(companyKnowledgeTable.bereich), asc(companyKnowledgeTable.reihenfolge), asc(companyKnowledgeTable.id));
    setKnowledge(rows.map(line));
  } catch (err) {
    logger.debug({ err }, "Company knowledge not loaded");
  }
  return knowledgeNow();
}

let interval: NodeJS.Timeout | null = null;
async function startProfileInterval(): Promise<void> {
  if (interval) return;
  await applyStartImportAn().catch((err) => logger.warn({ err }, "LUKAS_COLLECTION_IMPORT not applied"));
  await Promise.all([loadProfile(), loadKnowledge(), loadAiCredentials()]);
  interval = setInterval(() => void Promise.all([loadProfile(), loadKnowledge(), loadAiCredentials()]), 60_000);
  interval.unref();
  startAutoChoice();
}

/* ---------- Profil ---------- */

type ProfileInput = Partial<Omit<ProfileStand, "eingerichtet">> & { eingerichtet?: boolean };

const FIELD_BOUNDARY: Record<string, number> = {
  name: 80, firma: 120, branche: 120, website: 200, ort: 120, kontaktEmail: 200, telefonOeffentlich: 40, ueber: 4000,
};

function clean(value: unknown, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const s = String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  return s ? s.slice(0, FIELD_BOUNDARY[field] ?? 200) : null;
}

async function saveProfile(e: ProfileInput): Promise<ProfileStand | null> {
  const valuesValue: Record<string, unknown> = {};
  for (const field of ["name", "firma", "branche", "website", "ort", "kontaktEmail", "telefonOeffentlich", "ueber"] as const) {
    const v = clean(e[field], field);
    if (v !== undefined) valuesValue[field] = v;
  }
  if (e.art !== undefined) valuesValue.art = e.art === "selbststaendig" || e.art === "privat" ? e.art : null;
  if (e.eingerichtet === true) valuesValue.eingerichtetAm = new Date();
  if (e.eingerichtet === false) valuesValue.eingerichtetAm = null;
  valuesValue.updatedAt = new Date();
  await db.insert(profileTable).values({ id: 1, ...valuesValue })
    .onConflictDoUpdate({ target: profileTable.id, set: valuesValue });
  return loadProfile();
}

/* ---------- Modellwahl ---------- */

/** Saves the model selection from the dashboard; unguaranteed information is omitted. */
async function saveModelChoice(raw: unknown): Promise<ModelChoice> {
  const choice = cleanModelChoice(raw);
  const valuesValue = { modellwahl: choice, updatedAt: new Date() };
  await db.insert(profileTable).values({ id: 1, ...valuesValue })
    .onConflictDoUpdate({ target: profileTable.id, set: valuesValue });
  await loadProfile();
  return choice;
}

async function saveRuntime(raw: unknown): Promise<Runtime> {
  const newValue = cleanRuntime(raw, runtimeNow());
  const valuesValue = { betrieb: newValue, updatedAt: new Date() };
  await db.insert(profileTable).values({ id: 1, ...valuesValue })
    .onConflictDoUpdate({ target: profileTable.id, set: valuesValue });
  setRuntime(newValue);
  return newValue;
}

/* ---------- Firmenwissen ---------- */

type KnowledgeInput = {
  titel: string;
  inhalt: string;
  bereich?: string;
  oeffentlich?: boolean;
  quelle?: string;
  quelleDetail?: string | null;
  reihenfolge?: number;
};

function checkEntry(e: KnowledgeInput) {
  const title = String(e.titel ?? "").trim().slice(0, 200);
  const content = String(e.inhalt ?? "").replace(/\r\n/g, "\n").trim();
  if (!title) throw new Error(localizedCopy.checkEntryTitleMissing);
  if (!content) throw new Error(localizedCopy.checkEntryContentMissing);
  if (content.length > ENTRY_LIMIT) throw new Error(localizedCopy.checkEntryContentTooLongMaximumCharacters(`${ENTRY_LIMIT}`));
  return {
    titel: title,
    inhalt: content,
    bereich: alsArea(e.bereich),
    oeffentlich: e.oeffentlich === true,
    quelle: alsSource(e.quelle),
    quelleDetail: e.quelleDetail ? String(e.quelleDetail).slice(0, 500) : null,
    reihenfolge: Number.isFinite(e.reihenfolge) ? Math.trunc(e.reihenfolge as number) : 0,
  };
}

async function createKnowledgeAn(e: KnowledgeInput): Promise<KnowledgeEntry> {
  const [row] = await db.insert(companyKnowledgeTable).values(checkEntry(e)).returning();
  await loadKnowledge();
  return line(row);
}

async function changeKnowledge(id: number, e: Partial<KnowledgeInput>): Promise<KnowledgeEntry | null> {
  const [old] = await db.select().from(companyKnowledgeTable).where(eq(companyKnowledgeTable.id, id)).limit(1);
  if (!old) return null;
  const newValue = checkEntry({ ...line(old), ...e });
  // A concurrent edit cannot resurrect a previously public record after
  // an operator has restricted it. Patch only explicitly supplied fields.
  const changed=Object.fromEntries(Object.entries(newValue).filter(([key])=>Object.hasOwn(e,key)));
  const [row] = await db.update(companyKnowledgeTable).set({ ...changed, updatedAt: new Date() })
    .where(eq(companyKnowledgeTable.id, id)).returning();
  if(!row)return null;
  await loadKnowledge();
  return line(row);
}

async function deleteKnowledge(id: number): Promise<boolean> {
  const r = await db.delete(companyKnowledgeTable).where(eq(companyKnowledgeTable.id, id)).returning({ id: companyKnowledgeTable.id });
  await loadKnowledge();
  return r.length > 0;
}

/* - - -- - --- - Pre-occupation from the surroundings - */

/*
 * LUKAS_EINSCHUNG_IMPORT: JSON with {profile?, company knowledge? }. For operators who run their
 * installation as a configuration (Railway, Docker): Profile and company knowledge come from a
 * variable instead of from the repo. Only applied if there is no profile or company knowledge — a
 * change in the dashboard is never overwritten.
 */
async function applyStartImportAn(): Promise<void> {
  const raw = process.env.LUKAS_EINRICHTUNG_IMPORT?.trim();
  if (!raw) return;
  let data: { profil?: ProfileInput; firmenwissen?: KnowledgeInput[] };
  try {
    data = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    logger.warn("LUKAS_EINSCHUNG_IMPORT is not a valid JSON (also not base64)");
    return;
  }
  const [hatProfile] = await db.select({ id: profileTable.id }).from(profileTable).limit(1);
  if (!hatProfile && data.profil) {
    await saveProfile({ ...data.profil, eingerichtet: false });
    logger.info("Profile from LUKAS_EINRICHTUNG_IMPORT pre-occupied");
  }
  const [hatKnowledge] = await db.select({ id: companyKnowledgeTable.id }).from(companyKnowledgeTable).limit(1);
  if (!hatKnowledge && Array.isArray(data.firmenwissen) && data.firmenwissen.length) {
    for (const e of data.firmenwissen.slice(0, 200)) {
      try {
        await db.insert(companyKnowledgeTable).values(checkEntry({ ...e, quelle: e.quelle ?? "import" }));
      } catch (err) {
        logger.warn({ err, titel: e?.titel }, "Company knowledge entry skipped from import");
      }
    }
    logger.info({ anzahl: data.firmenwissen.length }, "Company knowledge pre-established from LUKAS_EINRICHTUNG_IMPORT");
  }
}

// Preserve the existing module API for consumers.
export { loadProfile as ladeProfil };
export { loadKnowledge as ladeWissen };
export { startProfileInterval as starteProfilTakt };
export type { ProfileInput as ProfilEingabe };
export { saveProfile as speichereProfil };
export { saveModelChoice as speichereModellWahl };
export { saveRuntime as speichereBetrieb };
export type { KnowledgeInput as WissensEingabe };
export { createKnowledgeAn as legeWissenAn };
export { changeKnowledge as aendereWissen };
export { deleteKnowledge as loescheWissen };
export { applyStartImportAn as wendeStartImportAn };
