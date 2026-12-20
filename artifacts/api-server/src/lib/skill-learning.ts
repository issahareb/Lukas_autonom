// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Learning new skills — from his own work and from other instruction. BEFORE. Lukas could create a
 * draft with skill_design if he thought something worthwhile. That almost never happened, and the
 * operator could only share a draft via the API. Three paths have been learned NOW, all ending in
 * the DRAFT (guidelines must never migrate into each train by themselves): 1st DESTILLATION (Roadmap
 * LRN-03). Where at least three similar runs used the same tools, a model call makes it a guide to
 * when, inputs, prerequisites, expiration, result, errors. SKILL.md files (open format by Claude,
 * Hermes, OpenClaw: YAML head with name/description, including the instructions) by text or URL.
 * Lukas can initiate this himself ("learn the skill under ..."). 3. Trial decisions use the latest
 * owner feedback for the actual skill revision.
 */
import { db, type ToolStep, skillsTable, pool } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { logger } from "./logger";

import {
  anleitungAusJson as guideOffJson, bilanzen as summaries, gruppen as groups, naechsterStatus as nextStatus, ohneGeheimnisse as withoutSecrets, parseSkillMd, pruefeAnleitung as checkGuide, rohUrl as rawUrl, schwach as weak,
  taskFingerprint, sourceExampleKeys, type Gruppe as Group, type Lauf as Run,
} from "./skill-learning-core";
export * from "./skill-learning-core";

// ── Datenbank ──────────────────────────────────────────────────────────────

async function createDraftAn(input: {
  name: string; beschreibung: string; anleitung: string; herkunft: string; quelle: Record<string, unknown>;
}): Promise<{ id: number; name: string; version: number; warnungen: string[] }> {
  const { skillName } = await import("./skills");
  const name = skillName(input.name);
  const guide = withoutSecrets(input.anleitung).slice(0, 6000);
  const description = withoutSecrets(input.beschreibung).replace(/\s+/g, " ").trim().slice(0, 200);
  if (!description) throw new RangeError("Beschreibung fehlt.");
  const warnings = checkGuide(`${description}\n${guide}`);
  const { rows } = await pool.query<{ v: number }>("SELECT COALESCE(MAX(version),0)::int AS v FROM lukas_skills WHERE name=$1", [name]);
  const version = rows[0].v + 1;
  const [r] = await db.insert(skillsTable).values({
    name, beschreibung: description, anleitung: guide, version, herkunft: input.herkunft, quelle: input.quelle, warnungen: warnings,
  }).returning({ id: skillsTable.id });
  return { id: r.id, name, version, warnungen: warnings };
}

async function skillImport(input: { text?: unknown; url?: unknown }): Promise<string> {
  let raw = typeof input.text === "string" ? input.text : "";
  let url = "";
  if (!raw.trim()) {
    if (typeof input.url !== "string" || !input.url.trim()) throw new RangeError("text oder url erforderlich.");
    url = rawUrl(input.url.trim());
    const { sicherFetch: safeFetch } = await import("./network-guard");
    const res = await safeFetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: "text/markdown,text/plain,*/*" } });
    if (!res.ok) throw new RangeError(`HTTP ${res.status} beim Abruf.`);
    raw = (await res.text()).slice(0, 40000);
    if (/^\s*<(!doctype|html)/i.test(raw)) throw new RangeError("Die Adresse liefert eine Webseite, keine SKILL.md. Nimm den Rohlink der Datei.");
  }
  const md = parseSkillMd(raw);
  const s = await createDraftAn({ ...md, herkunft: "import", quelle: url ? { url } : { text: true } });
  return `Skill "${s.name}" v${s.version} als Entwurf #${s.id} importiert.` +
    (s.warnungen.length ? ` Warnungen für {{BETREIBER}}: ${s.warnungen.join("; ")}.` : "") +
    " Aktiv wird er erst nach {{BETREIBERS}} Freigabe (Probe oder direkt).";
}

/** Chat runs of the last days: answers with tool steps + the request before. */
async function loadRuns(days = 30, limitValue = 1500): Promise<Run[]> {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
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
  FROM recent a ORDER BY a.created_at DESC, a.id DESC`, [since, limitValue]);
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

function distilledPrompt(g: Group): string {
  const examples = g.laeufe.slice(0, 5).map((l, i) =>
    `Lauf ${i + 1}\nAufgabe: ${withoutSecrets(l.aufgabe).slice(0, 400)}\nSchritte: ` +
    l.schritte.slice(0, 25).map((s) => `${s.tool}${s.ok ? "" : " (fehlgeschlagen)"}`).join(" → ")).join("\n\n");
  return `Du entwirfst aus wiederkehrenden Schritten eine Anleitung zur Prüfung. Ein gelungener Werkzeugaufruf belegt keinen Aufgabenerfolg.
Benutzte Werkzeuge: ${g.signatur.replace(/\+/g, ", ")}

${examples}

Antworte NUR mit JSON:
{"name":"kurz-mit-bindestrich","beschreibung":"ein Satz: wann man diesen Skill braucht","wann":"Auslöser","eingaben":["…"],"voraussetzungen":["…"],"ablauf":["Schritt mit Werkzeugname"],"ergebnis":"woran man erkennt, dass es fertig ist","fehlerfaelle":["Fehler → was tun"]}
Regeln: nur die genannten Werkzeuge; keine Zugangsdaten, Adressen oder Namen aus den Beispielen; keine zusätzlichen Rechte; verallgemeinern statt einen Lauf nacherzählen. Wenn die Läufe nichts Gemeinsames haben, antworte {"name":""}.`;
}

async function distill(g: Group): Promise<string | null> {
  const { callLukasModel } = await import("./ai/model-client");
  const { directRoute } = await import("./ai/model-router");
  const r = await callLukasModel({ quelle: "reflexion", route: directRoute("fast"), maxTokens: 1500, messages: [{ role: "user", content: distilledPrompt(g) }] });
  const m = /\{[\s\S]*\}/.exec(r.content ?? "");
  if (!m) return null;
  let j: Record<string, unknown>;
  try { j = JSON.parse(m[0]); } catch { return null; }
  const a = guideOffJson(j);
  if (!a || !a.beschreibung) return null;
  const s = await createDraftAn({ ...a, herkunft: "destilliert", quelle: {
    signatur: g.signatur, laeufe: g.laeufe.map(l => l.messageId).slice(0, 20),
    trainingTaskHashes: g.laeufe.slice(0, 5).map(l => taskFingerprint(l.aufgabe)),
  } });
  return s.name;
}

type MaintainResult = { laeufe: number; neu: string[]; befoerdert: string[]; zurueck: string[]; schwach: string[] };

/** Taelich from the consolidation; also by button in the dashboard. */
async function skillMaintain(opts: { hoechstensNeu?: number } = {}): Promise<MaintainResult> {
  const runs = await loadRuns();
  const erg: MaintainResult = { laeufe: runs.length, neu: [], befoerdert: [], zurueck: [], schwach: [] };
  const all = await db.select().from(skillsTable).limit(500);

  // Balance sheet, trial, forfeiture
  const excluded = new Map<string, ReadonlySet<string> | null>();
  for (const s of all) {
    if (s.herkunft === "destilliert" && s.status === "probe") {
      excluded.set(`${s.id}:${s.quelle?.trialId ?? "0"}`, sourceExampleKeys(s.quelle));
    }
  }
  const b = summaries(runs, excluded);
  for (const s of all) {
    if (s.status !== "aktiv" && s.status !== "probe") continue;
    const x = b.get(`${s.id}:${s.quelle?.trialId ?? "0"}`) ?? { erfolge: 0, fehlschlaege: 0 };
    const next = nextStatus(s.status, x);
    const labelled = s.status === "aktiv" && weak(x);
    const changed = await db.transaction(async tx => {
      const updated = await tx.update(skillsTable).set({
        erfolge: x.erfolge, fehlschlaege: x.fehlschlaege, updatedAt: new Date(),
        ...(next ? { status: next } : {}),
        ...(labelled ? { warnungen: [...new Set([...(s.warnungen ?? []), "schwache Erfolgsquote"])] } : {}),
      }).where(and(eq(skillsTable.id, s.id), eq(skillsTable.status, s.status),
        eq(skillsTable.quelle, s.quelle))).returning({id:skillsTable.id});
      if (!updated.length) return false;
      if (next === "aktiv") {
        await tx.execute(sql`UPDATE lukas_skills SET status='archiviert' WHERE name=${s.name} AND status='aktiv' AND id<>${s.id}`);
      }
      return true;
    });
    if (!changed) continue;
    if (next === "aktiv") {
      erg.befoerdert.push(s.name);
    } else if (next === "entwurf") erg.zurueck.push(s.name);
    if (labelled) erg.schwach.push(s.name);
  }

  // Distillation, capped: at most two new products per day
  const known = new Set(all.map((s) => String((s.quelle as Record<string, unknown> | null)?.signatur ?? "")).filter(Boolean));
  for (const g of groups(runs, known).slice(0, opts.hoechstensNeu ?? 2)) {
    try { const n = await distill(g); if (n) erg.neu.push(n); }
    catch (err) { logger.warn({ err, signatur: g.signatur }, "Skill distillation failed"); }
  }
  const { skillCacheLeeren: skillCacheClear } = await import("./skills");
  skillCacheClear();
  logger.info(erg, "Skill-care completed");
  return erg;
}

// Preserve the existing module API for consumers.
export { skillImport as skillImportieren };
export { loadRuns as ladeLaeufe };
export type { MaintainResult as PflegeErgebnis };
export { skillMaintain as skillPflege };
