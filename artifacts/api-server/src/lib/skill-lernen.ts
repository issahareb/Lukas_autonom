// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Neue Skills lernen — aus eigener Arbeit und aus fremden Anleitungen.
 *
 * VORHER. Lukas konnte mit skill_entwerfen einen Entwurf anlegen, wenn ihm
 * selbst einfiel, dass sich etwas lohnt. Das passierte fast nie, und einen
 * Entwurf freigeben konnte Betreiber nur ueber die API. Gelernt wurde nichts.
 *
 * JETZT drei Wege, alle enden im ENTWURF (eingeschleuste Anleitungen duerfen
 * nie von selbst in jeden Zug wandern):
 *
 *  1. DESTILLATION (Roadmap LRN-03). Die Konsolidierung sieht taeglich die
 *     Chat-Laeufe der letzten 30 Tage durch. Wo mindestens drei vergleichbare
 *     Laeufe dieselben Werkzeuge gebraucht haben, macht ein Modellaufruf
 *     daraus eine Anleitung: wann, Eingaben, Voraussetzungen, Ablauf,
 *     Ergebnis, Fehlerfaelle. Nur Werkzeuge, die wirklich benutzt wurden.
 *  2. IMPORT. SKILL.md-Dateien (offenes Format von Claude, Hermes, OpenClaw:
 *     YAML-Kopf mit name/description, darunter die Anleitung) per Text oder
 *     URL. Lukas kann das selbst anstossen ("lerne den Skill unter …").
 *  3. Wie bisher: skill_entwerfen.
 *
 * Draft discovery may use tool traces. Trial decisions use the latest
 * owner feedback for the actual skill revision. Unrated runs stay neutral.
 */
import { db, type ToolStep, skillsTable, pool } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { logger } from "./logger";

import {
  anleitungAusJson, bilanzen, gruppen, naechsterStatus, ohneGeheimnisse, parseSkillMd, pruefeAnleitung, rohUrl, schwach,
  taskFingerprint, sourceExampleKeys, type Gruppe, type Lauf,
} from "./skill-lernen-kern";
export * from "./skill-lernen-kern";

// ── Datenbank ──────────────────────────────────────────────────────────────

async function legeEntwurfAn(input: {
  name: string; beschreibung: string; anleitung: string; herkunft: string; quelle: Record<string, unknown>;
}): Promise<{ id: number; name: string; version: number; warnungen: string[] }> {
  const { skillName } = await import("./skills");
  const name = skillName(input.name);
  const anleitung = ohneGeheimnisse(input.anleitung).slice(0, 6000);
  const beschreibung = ohneGeheimnisse(input.beschreibung).replace(/\s+/g, " ").trim().slice(0, 200);
  if (!beschreibung) throw new RangeError("Beschreibung fehlt.");
  const warnungen = pruefeAnleitung(`${beschreibung}\n${anleitung}`);
  const { rows } = await pool.query<{ v: number }>("SELECT COALESCE(MAX(version),0)::int AS v FROM lukas_skills WHERE name=$1", [name]);
  const version = rows[0].v + 1;
  const [r] = await db.insert(skillsTable).values({
    name, beschreibung, anleitung, version, herkunft: input.herkunft, quelle: input.quelle, warnungen,
  }).returning({ id: skillsTable.id });
  return { id: r.id, name, version, warnungen };
}

export async function skillImportieren(input: { text?: unknown; url?: unknown }): Promise<string> {
  let roh = typeof input.text === "string" ? input.text : "";
  let url = "";
  if (!roh.trim()) {
    if (typeof input.url !== "string" || !input.url.trim()) throw new RangeError("text oder url erforderlich.");
    url = rohUrl(input.url.trim());
    const { sicherFetch } = await import("./netzschutz");
    const res = await sicherFetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: "text/markdown,text/plain,*/*" } });
    if (!res.ok) throw new RangeError(`HTTP ${res.status} beim Abruf.`);
    roh = (await res.text()).slice(0, 40000);
    if (/^\s*<(!doctype|html)/i.test(roh)) throw new RangeError("Die Adresse liefert eine Webseite, keine SKILL.md. Nimm den Rohlink der Datei.");
  }
  const md = parseSkillMd(roh);
  const s = await legeEntwurfAn({ ...md, herkunft: "import", quelle: url ? { url } : { text: true } });
  return `Skill "${s.name}" v${s.version} als Entwurf #${s.id} importiert.` +
    (s.warnungen.length ? ` Warnungen für {{BETREIBER}}: ${s.warnungen.join("; ")}.` : "") +
    " Aktiv wird er erst nach {{BETREIBERS}} Freigabe (Probe oder direkt).";
}

/** Chat-Laeufe der letzten Tage: Antworten mit Werkzeugschritten + die Bitte davor. */
export async function ladeLaeufe(tage = 30, grenze = 1500): Promise<Lauf[]> {
  const seit = new Date(Date.now() - tage * 24 * 3600 * 1000);
  // Bind each answer to its own closest preceding user turn. Independent
  // limits on user messages can otherwise pair a recent answer with an old task.
  const { rows } = await pool.query<{
    id: number; conversation_id: number; steps: ToolStep[]; task: string | null; rating: boolean | null;
  }>(`WITH recent AS (
    SELECT id,conversation_id,steps,created_at FROM lukas_messages
    WHERE role='assistant' AND steps IS NOT NULL AND created_at >= $1
    ORDER BY created_at DESC, id DESC LIMIT $2
  )
  SELECT a.id, a.conversation_id, a.steps,
    (SELECT left(m.content,600) FROM lukas_messages m
     WHERE m.role='user' AND m.conversation_id=a.conversation_id AND m.id<a.id
     AND m.created_at >= $1 ORDER BY m.id DESC LIMIT 1) AS task,
    (SELECT f.gelungen FROM lukas_erfahrungen f
     WHERE f.werkzeug='antwort' AND f.kontext='nachricht:'||a.id::text
       AND f.conversation_id=a.conversation_id AND f.created_at >= $1
     ORDER BY f.id DESC LIMIT 1) AS rating
  FROM recent a ORDER BY a.created_at DESC, a.id DESC`, [seit, grenze]);
  return rows.flatMap(a => {
    const tools = a.steps.filter(s => s.tool !== "gedanke" && s.tool !== "gedankengang");
    if (!tools.length) return [];
    return [{
      messageId: a.id, conversationId: a.conversation_id, aufgabe: a.task ?? "",
      schritte: tools.map(s => ({ tool: s.tool, input: s.input, result: s.tool === "skill_lesen" ? s.result : undefined, ok: s.ok })),
      bewertung: a.rating ?? undefined,
    }];
  });
}

function destillPrompt(g: Gruppe): string {
  const beispiele = g.laeufe.slice(0, 5).map((l, i) =>
    `Lauf ${i + 1}\nAufgabe: ${ohneGeheimnisse(l.aufgabe).slice(0, 400)}\nSchritte: ` +
    l.schritte.slice(0, 25).map((s) => `${s.tool}${s.ok ? "" : " (fehlgeschlagen)"}`).join(" → ")).join("\n\n");
  return `Du entwirfst aus wiederkehrenden Schritten eine Anleitung zur Prüfung. Ein gelungener Werkzeugaufruf belegt keinen Aufgabenerfolg.
Benutzte Werkzeuge: ${g.signatur.replace(/\+/g, ", ")}

${beispiele}

Antworte NUR mit JSON:
{"name":"kurz-mit-bindestrich","beschreibung":"ein Satz: wann man diesen Skill braucht","wann":"Auslöser","eingaben":["…"],"voraussetzungen":["…"],"ablauf":["Schritt mit Werkzeugname"],"ergebnis":"woran man erkennt, dass es fertig ist","fehlerfaelle":["Fehler → was tun"]}
Regeln: nur die genannten Werkzeuge; keine Zugangsdaten, Adressen oder Namen aus den Beispielen; keine zusätzlichen Rechte; verallgemeinern statt einen Lauf nacherzählen. Wenn die Läufe nichts Gemeinsames haben, antworte {"name":""}.`;
}

async function destilliere(g: Gruppe): Promise<string | null> {
  const { callLukasModel } = await import("./ai/model-client");
  const { directRoute } = await import("./ai/model-router");
  const r = await callLukasModel({ quelle: "reflexion", route: directRoute("fast"), maxTokens: 1500, messages: [{ role: "user", content: destillPrompt(g) }] });
  const m = /\{[\s\S]*\}/.exec(r.content ?? "");
  if (!m) return null;
  let j: Record<string, unknown>;
  try { j = JSON.parse(m[0]); } catch { return null; }
  const a = anleitungAusJson(j);
  if (!a || !a.beschreibung) return null;
  const s = await legeEntwurfAn({ ...a, herkunft: "destilliert", quelle: {
    signatur: g.signatur, laeufe: g.laeufe.map(l => l.messageId).slice(0, 20),
    trainingTaskHashes: g.laeufe.slice(0, 5).map(l => taskFingerprint(l.aufgabe)),
  } });
  return s.name;
}

export type PflegeErgebnis = { laeufe: number; neu: string[]; befoerdert: string[]; zurueck: string[]; schwach: string[] };

/** Taeglich aus der Konsolidierung; auch per Knopf im Dashboard. */
export async function skillPflege(opts: { hoechstensNeu?: number } = {}): Promise<PflegeErgebnis> {
  const laeufe = await ladeLaeufe();
  const erg: PflegeErgebnis = { laeufe: laeufe.length, neu: [], befoerdert: [], zurueck: [], schwach: [] };
  const alle = await db.select().from(skillsTable).limit(500);

  // 1. Bilanz, Probe, Verfall
  const excluded = new Map<string, ReadonlySet<string> | null>();
  for (const s of alle) {
    if (s.herkunft === "destilliert" && s.status === "probe") {
      excluded.set(`${s.id}:${s.quelle?.trialId ?? "0"}`, sourceExampleKeys(s.quelle));
    }
  }
  const b = bilanzen(laeufe, excluded);
  for (const s of alle) {
    if (s.status !== "aktiv" && s.status !== "probe") continue;
    const x = b.get(`${s.id}:${s.quelle?.trialId ?? "0"}`) ?? { erfolge: 0, fehlschlaege: 0 };
    const naechst = naechsterStatus(s.status, x);
    const markiert = s.status === "aktiv" && schwach(x);
    const changed = await db.transaction(async tx => {
      const updated = await tx.update(skillsTable).set({
        erfolge: x.erfolge, fehlschlaege: x.fehlschlaege, updatedAt: new Date(),
        ...(naechst ? { status: naechst } : {}),
        ...(markiert ? { warnungen: [...new Set([...(s.warnungen ?? []), "schwache Erfolgsquote"])] } : {}),
      }).where(and(eq(skillsTable.id, s.id), eq(skillsTable.status, s.status),
        eq(skillsTable.quelle, s.quelle))).returning({id:skillsTable.id});
      if (!updated.length) return false;
      if (naechst === "aktiv") {
        await tx.execute(sql`UPDATE lukas_skills SET status='archiviert' WHERE name=${s.name} AND status='aktiv' AND id<>${s.id}`);
      }
      return true;
    });
    if (!changed) continue;
    if (naechst === "aktiv") {
      erg.befoerdert.push(s.name);
    } else if (naechst === "entwurf") erg.zurueck.push(s.name);
    if (markiert) erg.schwach.push(s.name);
  }

  // 2. Destillation, gedeckelt: hoechstens zwei neue Entwuerfe pro Tag
  const bekannt = new Set(alle.map((s) => String((s.quelle as Record<string, unknown> | null)?.signatur ?? "")).filter(Boolean));
  for (const g of gruppen(laeufe, bekannt).slice(0, opts.hoechstensNeu ?? 2)) {
    try { const n = await destilliere(g); if (n) erg.neu.push(n); }
    catch (err) { logger.warn({ err, signatur: g.signatur }, "Skill-Destillation fehlgeschlagen"); }
  }
  const { skillCacheLeeren } = await import("./skills");
  skillCacheLeeren();
  logger.info(erg, "Skill-Pflege abgeschlossen");
  return erg;
}
