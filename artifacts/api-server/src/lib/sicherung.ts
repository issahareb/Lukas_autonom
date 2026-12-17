// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Export, Import und Zuruecksetzen.
 *
 * EXPORT: alles, was diesen Lukas ausmacht, als eine JSON-Datei — Profil,
 * Firmenwissen, Gedaechtnis, Ziele, Tagebuch, Gespraeche, Skills, Telefon-
 * und Verbrauchsdaten. Geheimnisse bleiben draussen: Zugaenge (verschluesselte
 * Werte), OAuth-Token der MCP-Server. Die Datei ist zugleich Sicherung und
 * Umzugspaket: ein anderer Lukas kann sie im Einrichtungsassistenten einlesen.
 *
 * ZURUECKSETZEN ("persoenlich neu"): loescht, was Lukas ueber seinen Betreiber
 * gelernt und mit ihm erlebt hat. Es bleibt, was Geschaeft und Betrieb
 * braucht: Telefonanfragen, Kontakte und Anrufliste, Rueckrufe, Verbrauch und
 * Belege, Zugaenge, MCP-Server, Not-Stopp, Aktionsbuch, Freigaben,
 * Dauerauftraege, Firmenwissen und das Profil. Der Einrichtungsassistent
 * erscheint danach wieder (vorbelegt).
 *
 * Beides verlangt den Betreiber-Token (private API). Das Zuruecksetzen
 * verlangt zusaetzlich das Wort ZURUECKSETZEN und laeuft in EINER Transaktion.
 */
import { pool } from "@workspace/db";
import { URHEBER } from "../../../../lib/lukas-core/src/urheber";
import { ladeProfil, ladeWissen } from "./profil";
import { logger } from "./logger";

export const EXPORT_FORMAT = "lukas-export";
export const EXPORT_VERSION = 1;

/** Reihenfolge = Reihenfolge im Export. Fehlende Tabellen werden uebersprungen. */
const EXPORT_TABELLEN = [
  "lukas_profil", "lukas_firmenwissen",
  "lukas_memories", "lukas_claims", "lukas_episodes", "lukas_actions", "lukas_strategies", "lukas_erfahrungen", "lukas_known_agents",
  "lukas_goals", "lukas_ziel_arbeit", "lukas_diary", "lukas_status", "lukas_emotions", "lukas_character", "lukas_autonomie_stand",
  "lukas_skills", "lukas_subagents", "lukas_dauerauftraege", "lukas_code_proposals", "lukas_meldungen", "lukas_approvals",
  "lukas_conversations", "lukas_messages", "lukas_attachments", "lukas_arbeitsfortschritt", "lukas_lauf_schritte", "lukas_media_jobs",
  "lukas_telefon_nummern", "lukas_telefon_anrufe", "lukas_telefon_gedaechtnis", "lukas_telefon_anfragen", "lukas_rueckrufe", "lukas_sms",
  "lukas_mcp_servers", "lukas_aktionen", "lukas_notstopp", "lukas_versand",
  "lukas_tageskosten", "lukas_verbrauch_auftraege", "lukas_verbrauch_abnahmen", "lukas_verbrauch_berichte",
] as const;

/** Spalten, die nie exportiert werden (Geheimnisse). */
const GEHEIME_SPALTEN: Record<string, string[]> = {
  lukas_mcp_servers: ["tokens", "client_info", "oauth_state", "code_verifier", "headers"],
};

/** Was beim Zuruecksetzen geloescht wird. Kinder vor Eltern. */
export const PERSOENLICHE_TABELLEN = [
  "lukas_arbeitsfortschritt", "lukas_attachments", "lukas_messages", "lukas_conversations", "lukas_lauf_schritte",
  "lukas_memories", "lukas_claims", "lukas_episodes", "lukas_actions", "lukas_strategies", "lukas_erfahrungen", "lukas_known_agents",
  "lukas_ziel_arbeit", "lukas_goals", "lukas_diary", "lukas_emotions", "lukas_character", "lukas_status", "lukas_autonomie_stand",
  "lukas_skills", "lukas_subagents", "lukas_meldungen", "lukas_media_jobs", "lukas_telefon_gedaechtnis",
] as const;

async function vorhandeneTabellen(): Promise<Set<string>> {
  const r = await pool.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()",
  );
  return new Set(r.rows.map((x) => x.table_name));
}

async function spalten(tabelle: string): Promise<string[]> {
  const r = await pool.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position",
    [tabelle],
  );
  const geheim = new Set(GEHEIME_SPALTEN[tabelle] ?? []);
  return r.rows.map((x) => x.column_name).filter((c) => !geheim.has(c));
}

const ident = (n: string) => `"${n.replace(/"/g, '""')}"`;

/**
 * Schreibt den Export stueckweise (Tabelle fuer Tabelle, 2000 Zeilen pro
 * Abfrage), damit auch ein grosses Gedaechtnis nicht im Speicher landet.
 */
export async function schreibeExport(schreibe: (teil: string) => void | Promise<void>): Promise<{ tabellen: number; zeilen: number }> {
  const da = await vorhandeneTabellen();
  let zeilen = 0;
  let tabellen = 0;
  await schreibe(`{"format":${JSON.stringify(EXPORT_FORMAT)},"version":${EXPORT_VERSION},"erstelltAm":${JSON.stringify(new Date().toISOString())},` +
    `"urheber":${JSON.stringify({ name: URHEBER.name, portfolio: URHEBER.portfolio })},` +
    `"hinweis":"Ohne Zugangsdaten und OAuth-Token. Einlesen: Einrichtung oder Einstellungen › Import.","tabellen":{`);
  let ersteTabelle = true;
  for (const t of EXPORT_TABELLEN) {
    if (!da.has(t)) continue;
    const cols = await spalten(t);
    if (!cols.length) continue;
    await schreibe(`${ersteTabelle ? "" : ","}${JSON.stringify(t)}:[`);
    ersteTabelle = false;
    tabellen++;
    let ersteZeile = true;
    const hatId = cols.includes("id");
    for (let offset = 0; ; offset += 2000) {
      const r = await pool.query(
        `SELECT ${cols.map(ident).join(",")} FROM ${ident(t)} ${hatId ? "ORDER BY id" : ""} LIMIT 2000 OFFSET ${offset}`,
      );
      for (const row of r.rows) {
        await schreibe((ersteZeile ? "" : ",") + JSON.stringify(row));
        ersteZeile = false;
        zeilen++;
      }
      if (r.rows.length < 2000) break;
    }
    await schreibe("]");
  }
  await schreibe("}}");
  return { tabellen, zeilen };
}

export async function zaehlePersoenliches(): Promise<Record<string, number>> {
  const da = await vorhandeneTabellen();
  const out: Record<string, number> = {};
  for (const t of PERSOENLICHE_TABELLEN) {
    if (!da.has(t)) continue;
    const r = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM ${ident(t)}`);
    out[t] = r.rows[0]?.n ?? 0;
  }
  return out;
}

export async function setzePersoenlichesZurueck(): Promise<Record<string, number>> {
  const da = await vorhandeneTabellen();
  const client = await pool.connect();
  const geloescht: Record<string, number> = {};
  try {
    await client.query("BEGIN");
    for (const t of PERSOENLICHE_TABELLEN) {
      if (!da.has(t)) continue;
      const r = await client.query(`DELETE FROM ${ident(t)}`);
      geloescht[t] = r.rowCount ?? 0;
    }
    if (da.has("lukas_profil")) {
      await client.query("UPDATE lukas_profil SET eingerichtet_am = NULL, updated_at = now() WHERE id = 1");
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await Promise.all([ladeProfil(), ladeWissen()]);
  logger.warn({ geloescht }, "Lukas persönlich zurückgesetzt");
  return geloescht;
}

/* ---------- Import eines Lukas-Exports ---------- */

type ExportDatei = { format?: unknown; version?: unknown; tabellen?: Record<string, unknown> };

/** Was ein Lukas-Export beim Einlesen beitraegt: nur Wissen, keine Betriebsdaten. */
export type ImportAuswahl = { profil: boolean; firmenwissen: boolean; erinnerungen: boolean; ziele: boolean; tagebuch: boolean; skills: boolean };

export function pruefeExport(daten: unknown): ExportDatei {
  const d = daten as ExportDatei;
  if (!d || typeof d !== "object" || d.format !== EXPORT_FORMAT || typeof d.tabellen !== "object" || !d.tabellen) {
    throw new Error("Das ist kein Lukas-Export (format: lukas-export).");
  }
  if (typeof d.version !== "number" || d.version > EXPORT_VERSION) {
    throw new Error("Dieser Export stammt aus einer neueren Lukas-Version.");
  }
  return d;
}

export function exportUebersicht(d: ExportDatei): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [t, rows] of Object.entries(d.tabellen ?? {})) if (Array.isArray(rows)) out[t] = rows.length;
  return out;
}

const str = (v: unknown, max = 20_000) => (typeof v === "string" ? v.slice(0, max) : v == null ? null : String(v).slice(0, max));
const zahl = (v: unknown, std: number) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : std);

export async function leseExportEin(daten: unknown, auswahl: ImportAuswahl): Promise<Record<string, number>> {
  const d = pruefeExport(daten);
  const t = d.tabellen as Record<string, Array<Record<string, unknown>>>;
  const rows = (name: string) => (Array.isArray(t[name]) ? t[name] : []).slice(0, 50_000);
  const ergebnis: Record<string, number> = {};
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (auswahl.profil) {
      const p = rows("lukas_profil")[0];
      if (p) {
        await client.query(
          `INSERT INTO lukas_profil (id,name,art,firma,branche,website,ort,kontakt_email,telefon_oeffentlich,ueber,updated_at)
           VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,now())
           ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,art=EXCLUDED.art,firma=EXCLUDED.firma,branche=EXCLUDED.branche,
             website=EXCLUDED.website,ort=EXCLUDED.ort,kontakt_email=EXCLUDED.kontakt_email,telefon_oeffentlich=EXCLUDED.telefon_oeffentlich,ueber=EXCLUDED.ueber,updated_at=now()`,
          [str(p.name, 80), str(p.art, 20), str(p.firma, 120), str(p.branche, 120), str(p.website, 200), str(p.ort, 120), str(p.kontakt_email, 200), str(p.telefon_oeffentlich, 40), str(p.ueber, 4000)],
        );
        ergebnis.profil = 1;
      }
    }
    if (auswahl.firmenwissen) {
      let n = 0;
      for (const w of rows("lukas_firmenwissen")) {
        if (!w.titel || !w.inhalt) continue;
        await client.query(
          "INSERT INTO lukas_firmenwissen (titel,inhalt,bereich,oeffentlich,quelle,quelle_detail,reihenfolge) VALUES ($1,$2,$3,$4,'import',$5,$6)",
          [str(w.titel, 200), str(w.inhalt, 40_000), str(w.bereich, 30) ?? "sonstiges", w.oeffentlich !== false, str(w.quelle_detail, 500), zahl(w.reihenfolge, 0)],
        );
        n++;
      }
      ergebnis.firmenwissen = n;
    }
    if (auswahl.erinnerungen) {
      let n = 0;
      for (const m of rows("lukas_memories")) {
        if (!m.content) continue;
        await client.query(
          "INSERT INTO lukas_memories (content,category,importance,tags) VALUES ($1,$2,$3,$4)",
          [str(m.content), str(m.category, 60) ?? "personal", Math.min(10, Math.max(1, zahl(m.importance, 5))), JSON.stringify(Array.isArray(m.tags) ? m.tags.map(String).slice(0, 20) : [])],
        );
        n++;
      }
      ergebnis.erinnerungen = n;
    }
    if (auswahl.ziele) {
      let n = 0;
      for (const g of rows("lukas_goals")) {
        if (!g.title) continue;
        await client.query(
          "INSERT INTO lukas_goals (title,description,status,priority,progress) VALUES ($1,$2,$3,$4,$5)",
          [str(g.title, 500), str(g.description) ?? "", str(g.status, 30) ?? "active", str(g.priority, 30) ?? "medium", str(g.progress) ?? ""],
        );
        n++;
      }
      ergebnis.ziele = n;
    }
    if (auswahl.tagebuch) {
      let n = 0;
      for (const e of rows("lukas_diary")) {
        if (!e.content) continue;
        await client.query("INSERT INTO lukas_diary (content,mood) VALUES ($1,$2)", [str(e.content), str(e.mood, 60) ?? "neutral"]);
        n++;
      }
      ergebnis.tagebuch = n;
    }
    if (auswahl.skills) {
      let n = 0;
      for (const s of rows("lukas_skills")) {
        if (!s.name || !s.anleitung) continue;
        // Importierte Skills sind Entwuerfe: der Betreiber gibt sie neu frei.
        const r = await client.query(
          `INSERT INTO lukas_skills (name,beschreibung,anleitung,status,herkunft)
           VALUES ($1,$2,$3,'entwurf','import')`,
          [str(s.name, 120), str(s.beschreibung, 1000) ?? "", str(s.anleitung)],
        );
        n += r.rowCount ?? 0;
      }
      ergebnis.skills = n;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await Promise.all([ladeProfil(), ladeWissen()]);
  return ergebnis;
}
