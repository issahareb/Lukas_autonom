// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { contextIndex } from "@workspace/lukas-core/agent/context-space";
import { libBackupMessages as localizedCopy } from "../locales/de";
/**
 * Export operator data without credentials or MCP tokens. The setup wizard
 * can restore the archive. A personal reset clears learned state and leaves
 * business records, company knowledge, contact settings and approvals intact.
 * The private API requires an operator token. Reset also needs confirmation
 * and runs inside one transaction.
 */
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { insertRevisionIn } from "./skill-revisions";
import { skillName } from "./skills";
import { checkGuide as reviewGuide } from "./skill-learning-core";
import { AUTHOR } from "../../../../lib/lukas-core/src/author";
import { loadProfile, loadKnowledge } from "./profile";
import { logger } from "./logger";

export const EXPORT_FORMAT = "lukas-export";
export const EXPORT_VERSION = 1;

/** Order = Order in export. Missing tables are skipped. */
const EXPORT_TABLES = [
  "lukas_profil", "lukas_firmenwissen",
  "lukas_memories", "lukas_claims", "lukas_episodes", "lukas_actions", "lukas_strategies", "lukas_erfahrungen", "lukas_known_agents",
  "lukas_goals", "lukas_ziel_arbeit", "lukas_ziel_berichte", "lukas_diary", "lukas_status", "lukas_emotions", "lukas_character", "lukas_autonomie_stand",
  "lukas_skills", "lukas_subagents", "lukas_gruppen", "lukas_gruppen_nachrichten", "lukas_dauerauftraege", "lukas_code_proposals", "lukas_meldungen", "lukas_approvals",
  "lukas_conversations", "lukas_messages", "lukas_attachments", "lukas_attachment_chunks", "lukas_arbeitsfortschritt", "lukas_lauf_schritte", "lukas_media_jobs",
  "lukas_phone_inbox_settings", "lukas_telefon_nummern", "lukas_telefon_anrufe", "lukas_telefon_gedaechtnis", "lukas_telefon_anfragen", "lukas_rueckrufe", "lukas_sms",
  "lukas_mcp_servers", "lukas_websites", "lukas_aktionen", "lukas_notstopp", "lukas_versand",
  "lukas_work_budget", "lukas_work_charges", "lukas_tageskosten", "lukas_verbrauch_auftraege", "lukas_verbrauch_abnahmen", "lukas_verbrauch_berichte",
] as const;

/** Columns that are never exported (secrets). */
const SECRET_COLUMNS: Record<string, string[]> = {
  lukas_mcp_servers: ["tokens", "client_info", "oauth_state", "code_verifier", "headers"],
};

/** What's going to be deleted when you're sitting back. Children in front of parents. */
export const PERSONAL_TABLES = [
  "lukas_arbeitsfortschritt", "lukas_attachment_chunks", "lukas_attachments", "lukas_messages", "lukas_conversations", "lukas_lauf_schritte",
  "lukas_memories", "lukas_claims", "lukas_episodes", "lukas_actions", "lukas_strategies", "lukas_erfahrungen", "lukas_known_agents",
  "lukas_ziel_berichte", "lukas_ziel_arbeit", "lukas_goals", "lukas_diary", "lukas_emotions", "lukas_character", "lukas_status", "lukas_autonomie_stand",
  "lukas_skills", "lukas_gruppen_nachrichten", "lukas_gruppen", "lukas_subagents", "lukas_meldungen", "lukas_media_jobs", "lukas_telefon_gedaechtnis",
] as const;

async function existingTables(client: Pick<PoolClient, "query"> = pool): Promise<Set<string>> {
  const r = await client.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()",
  );
  return new Set(r.rows.map((x) => x.table_name));
}

async function columns(client: PoolClient, table: string): Promise<string[]> {
  const r = await client.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position",
    [table],
  );
  const secret = new Set(SECRET_COLUMNS[table] ?? []);
  return r.rows.map((x) => x.column_name).filter((c) => !secret.has(c));
}

const ident = (n: string) => `"${n.replace(/"/g, '""')}"`;

/**
 * Write the export piece by piece (table by table, 2000 lines per query) so that even a large memory
 * does not end up.
 */
export async function writeExport(write: (part: string) => void | Promise<void>): Promise<{ tabellen: number; zeilen: number }> {
  const client = await pool.connect();
  try {
    // All pages, including attachment metadata and chunks, share a single MVCC snapshot.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await exportSnapshot(client, write);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}

async function exportSnapshot(client: PoolClient, write: (part: string) => void | Promise<void>) {
  const present = await existingTables(client);
  let lines = 0;
  let tables = 0;
  await write(`{"format":${JSON.stringify(EXPORT_FORMAT)},"version":${EXPORT_VERSION},"erstelltAm":${JSON.stringify(new Date().toISOString())},` +
    `"urheber":${JSON.stringify({ name: AUTHOR.name, portfolio: AUTHOR.portfolio })},` +
    localizedCopy.writeExportNoteWithoutAccessDataOauth);
  let firstTable = true;
  for (const t of EXPORT_TABLES) {
    if (!present.has(t)) continue;
    const cols = await columns(client,t);
    if (!cols.length) continue;
    await write(`${firstTable ? "" : ","}${JSON.stringify(t)}:[`);
    firstTable = false;
    tables++;
    let firstLine = true;
    const order = t === "lukas_attachment_chunks" ? "ORDER BY attachment_id, part" : cols.includes("id") ? "ORDER BY id" : "";
    const page = t === "lukas_attachment_chunks" ? 4 : t === "lukas_attachments" ? 1 : 2000;
    for (let offset = 0; ; offset += page) {
      const r = await client.query(
        `SELECT ${cols.map(ident).join(",")} FROM ${ident(t)} ${order} LIMIT ${page} OFFSET ${offset}`,
      );
      for (const row of r.rows) {
        await write((firstLine ? "" : ",") + JSON.stringify(row));
        firstLine = false;
        lines++;
      }
      if (r.rows.length < page) break;
    }
    await write("]");
  }
  await write("}}");
  return { tabellen: tables, zeilen: lines };
}

export async function countPersonal(): Promise<Record<string, number>> {
  const present = await existingTables();
  const out: Record<string, number> = {};
  for (const t of PERSONAL_TABLES) {
    if (!present.has(t)) continue;
    const r = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM ${ident(t)}`);
    out[t] = r.rows[0]?.n ?? 0;
  }
  return out;
}

export async function resetPersonalData(): Promise<Record<string, number>> {
  const present = await existingTables();
  const client = await pool.connect();
  const deleted: Record<string, number> = {};
  try {
    await client.query("BEGIN");
    for (const t of PERSONAL_TABLES) {
      if (!present.has(t)) continue;
      const r = await client.query(`DELETE FROM ${ident(t)}`);
      deleted[t] = r.rowCount ?? 0;
    }
    if (present.has("lukas_profil")) {
      await client.query("UPDATE lukas_profil SET eingerichtet_am = NULL, updated_at = now() WHERE id = 1");
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await Promise.all([loadProfile(), loadKnowledge()]);
  logger.warn({ geloescht: deleted }, "Lukas personally reset");
  return deleted;
}

/* - - - - Import of a Lukas export - */

type ExportFile = { format?: unknown; version?: unknown; tabellen?: Record<string, unknown> };

/** What a Lukas export contributes when reading: only knowledge, no operating data. */
export type ImportSelection = { profil: boolean; firmenwissen: boolean; erinnerungen: boolean; ziele: boolean; tagebuch: boolean; skills: boolean };

export function checkExport(data: unknown): ExportFile {
  const d = data as ExportFile;
  if (!d || typeof d !== "object" || d.format !== EXPORT_FORMAT || typeof d.tabellen !== "object" || !d.tabellen) {
    throw new Error(localizedCopy.checkExportNotLukasExportFormatLukas);
  }
  if (typeof d.version !== "number" || d.version > EXPORT_VERSION) {
    throw new Error(localizedCopy.checkExportExportComesNewerVersionLukas);
  }
  return d;
}

export function exportOverview(d: ExportFile): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [t, rows] of Object.entries(d.tabellen ?? {})) if (Array.isArray(rows)) out[t] = rows.length;
  return out;
}

const str = (v: unknown, max = 20_000) => (typeof v === "string" ? v.slice(0, max) : v == null ? null : String(v).slice(0, max));
const number = (v: unknown, hours: number) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : hours);

export async function importBackup(data: unknown, selection: ImportSelection): Promise<Record<string, number>> {
  if (!privateKnowledgeAllowed()) throw new Error("Personal import unavailable in this task.");
  const d = checkExport(data);
  const t = d.tabellen as Record<string, Array<Record<string, unknown>>>;
  const rows = (name: string) => (Array.isArray(t[name]) ? t[name] : []).slice(0, 50_000);
  const result: Record<string, number> = {};
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (selection.profil) {
      const p = rows("lukas_profil")[0];
      if (p) {
        await client.query(
          `INSERT INTO lukas_profil (id,name,art,firma,branche,website,ort,kontakt_email,telefon_oeffentlich,ueber,updated_at)
           VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,now())
           ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,art=EXCLUDED.art,firma=EXCLUDED.firma,branche=EXCLUDED.branche,
             website=EXCLUDED.website,ort=EXCLUDED.ort,kontakt_email=EXCLUDED.kontakt_email,telefon_oeffentlich=EXCLUDED.telefon_oeffentlich,ueber=EXCLUDED.ueber,updated_at=now()`,
          [str(p.name, 80), str(p.art, 20), str(p.firma, 120), str(p.branche, 120), str(p.website, 200), str(p.ort, 120), str(p.kontakt_email, 200), str(p.telefon_oeffentlich, 40), str(p.ueber, 4000)],
        );
        result.profil = 1;
      }
    }
    if (selection.firmenwissen) {
      let n = 0;
      for (const w of rows("lukas_firmenwissen")) {
        if (!w.titel || !w.inhalt) continue;
        await client.query(
          "INSERT INTO lukas_firmenwissen (titel,inhalt,bereich,oeffentlich,quelle,quelle_detail,reihenfolge) VALUES ($1,$2,$3,$4,'import',$5,$6)",
          [str(w.titel, 200), str(w.inhalt, 40_000), str(w.bereich, 30) ?? "sonstiges", w.oeffentlich === true, str(w.quelle_detail, 500), number(w.reihenfolge, 0)],
        );
        n++;
      }
      result.firmenwissen = n;
    }
    if (selection.erinnerungen) {
      // A portable knowledge transfer has no foreign keys into the original
      // history. Carry only live entries and preserve effective dates.
      const current = new Map<string, Record<string,unknown>>();
      for (const m of rows("lukas_memories")) {
        if (typeof m?.content !== "string" || m.gueltig_bis != null || m.ersetzt_durch != null ||
            m.deleted_at != null || m.status === "retracted" || m.deleted === true) continue;
        const content = m.content.trim();
        if (!content || content.length > 20000 || cleanKnowledge(content)!==content) continue;
        const key = content.normalize("NFC");
        if (current.has(key)) continue;
        const rawTags = Array.isArray(m.tags) ? m.tags.filter((v): v is string=>typeof v==="string").slice(0,20) : [];
        const tags = rawTags.map(v=>cleanKnowledge(v).slice(0,200));
        const stamp = typeof m.created_at === "string" ? Date.parse(m.created_at) : NaN;
        const category = typeof m.category==="string" && /^[a-z][a-z0-9_-]{0,59}$/.test(m.category) ?
          m.category : "external";
        const origin = tags.includes("import") ? "external" : category;
        const { contextSpace, goalRefs } = contextIndex(content, origin, tags);
        current.set(key,{content, category:origin, space:contextSpace, goals:goalRefs,
          importance:Math.min(10, Math.max(1, number(m.importance,5))), tags,
          observed:Number.isFinite(stamp) && stamp > 0 && stamp <= Date.now() ? new Date(stamp).toISOString() : null});
      }
      // Serialize archive transfers, then compare against the full local
      // history including superseded versions. A new copy cannot revive one.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('memory-transfer', 92))");
      const imported = await client.query(`
        INSERT INTO lukas_memories(content,category,importance,tags,context_space,goal_refs,created_at)
        SELECT x.content,x.category,x.importance,x.tags,x.space,x.goals,COALESCE(x.observed AT TIME ZONE 'UTC',now() AT TIME ZONE 'UTC')
        FROM jsonb_to_recordset($1::jsonb) AS x(content text,category text,importance int,tags jsonb,space text,goals integer[],observed timestamptz)
        WHERE NOT EXISTS (SELECT 1 FROM lukas_memories old WHERE normalize(btrim(old.content), NFC) = normalize(x.content, NFC))`,
        [JSON.stringify([...current.values()])]);
      result.erinnerungen = imported.rowCount??0;
    }
    if (selection.ziele) {
      let n = 0;
      for (const g of rows("lukas_goals")) {
        if (!g.title) continue;
        await client.query(
          "INSERT INTO lukas_goals (title,description,status,priority,progress) VALUES ($1,$2,$3,$4,$5)",
          [str(g.title, 500), str(g.description) ?? "", str(g.status, 30) ?? "active", str(g.priority, 30) ?? "medium", str(g.progress) ?? ""],
        );
        n++;
      }
      result.ziele = n;
    }
    if (selection.tagebuch) {
      let n = 0;
      for (const e of rows("lukas_diary")) {
        if (!e.content) continue;
        await client.query("INSERT INTO lukas_diary (content,mood) VALUES ($1,$2)", [str(e.content), str(e.mood, 60) ?? "neutral"]);
        n++;
      }
      result.tagebuch = n;
    }
    if (selection.skills) {
      let n = 0;
      const drafts = rows("lukas_skills").flatMap(s=>{
        if (!s?.name || typeof s.anleitung!=="string" || !s.anleitung.trim()) return [];
        const guide=s.anleitung, description=str(s.beschreibung,1000)??"";
        if (guide.length>20_000 || [String(s.name),guide,description].some(text=>cleanKnowledge(text)!==text)) return [];
        let name:string;
        try { name = skillName(s.name); } catch { return []; }
        // Never trust a previous approval, trial, or a reference to a
        // different installation's training messages.
        return [{name, beschreibung:description, anleitung:guide, herkunft:s.herkunft==="destilliert"?"destilliert":"import",
          quelle:{imported:true},warnungen:reviewGuide(description+"\n"+guide)}];
      });
      // Consistent lock order across concurrent imports.
      for (const draft of drafts.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
        await insertRevisionIn(client,draft);
        n++;
      }
      result.skills = n;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await Promise.all([loadProfile(), loadKnowledge()]);
  return result;
}

// Preserve the existing module API for consumers.
export { PERSONAL_TABLES as PERSOENLICHE_TABELLEN };
export { writeExport as schreibeExport };
export { countPersonal as zaehlePersoenliches };
export { resetPersonalData as setzePersoenlichesZurueck };
export type { ImportSelection as ImportAuswahl };
export { checkExport as pruefeExport };
export { exportOverview as exportUebersicht };
export { importBackup as leseExportEin };
