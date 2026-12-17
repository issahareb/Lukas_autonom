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
 *     Chat-Laeufe der letzten 30 Tage durch. Wo mindestens drei erfolgreiche
 *     Laeufe dieselben Werkzeuge gebraucht haben, macht ein Modellaufruf
 *     daraus eine Anleitung: wann, Eingaben, Voraussetzungen, Ablauf,
 *     Ergebnis, Fehlerfaelle. Nur Werkzeuge, die wirklich benutzt wurden.
 *  2. IMPORT. SKILL.md-Dateien (offenes Format von Claude, Hermes, OpenClaw:
 *     YAML-Kopf mit name/description, darunter die Anleitung) per Text oder
 *     URL. Lukas kann das selbst anstossen ("lerne den Skill unter …").
 *  3. Wie bisher: skill_entwerfen.
 *
 * PROBE STATT BLINDER FREIGABE (Abnahme LRN-03: "zwei neue Varianten
 * bestehen vor Promotion"). Betreiber schaltet einen Entwurf auf "probe": Lukas
 * sieht ihn dann, als Probe markiert. Nach zwei erfolgreichen Laeufen mit dem
 * Skill wird er von selbst aktiv, nach zwei gescheiterten faellt er in den
 * Entwurf zurueck. Aktive Skills mit schlechter Quote werden markiert
 * (Verfall, LRN-05) — archiviert wird nicht automatisch.
 *
 * WAS ALS ERFOLG GILT. Kein Modellurteil, nur was ohnehin anfaellt: kein
 * Daumen runter, letzter Werkzeugschritt gelungen, hoechstens 30 % Fehlschlaege.
 * Ein Daumen hoch zaehlt immer als Erfolg.
 */
import { db, messages, erfahrungenTable, skillsTable, pool } from "@workspace/db";
import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import { logger } from "./logger";

import {
  anleitungAusJson, bilanzen, gruppen, naechsterStatus, ohneGeheimnisse, parseSkillMd, pruefeAnleitung, rohUrl, schwach,
  type Gruppe, type Lauf,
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
  const antworten = await db.select().from(messages)
    .where(and(eq(messages.role, "assistant"), isNotNull(messages.steps), gte(messages.createdAt, seit)))
    .orderBy(desc(messages.createdAt)).limit(grenze);
  if (!antworten.length) return [];
  const bitten = await db.select({ id: messages.id, conversationId: messages.conversationId, content: messages.content })
    .from(messages).where(and(eq(messages.role, "user"), gte(messages.createdAt, seit))).orderBy(messages.id).limit(grenze * 2);
  const bewertungen = await db.select({ kontext: erfahrungenTable.kontext, gelungen: erfahrungenTable.gelungen })
    .from(erfahrungenTable).where(and(eq(erfahrungenTable.werkzeug, "antwort"), gte(erfahrungenTable.createdAt, seit))).limit(5000);
  const urteil = new Map(bewertungen.map((b) => [Number(b.kontext.replace("nachricht:", "")), b.gelungen]));
  // Gedanken (Arbeitsverlauf im Chat) sind keine Werkzeugschritte.
  const werkzeugSchritte = (a: (typeof antworten)[number]) => (a.steps ?? []).filter((s) => s.tool !== "gedanke" && s.tool !== "gedankengang");
  return antworten.filter((a) => werkzeugSchritte(a).length > 0).map((a) => {
    const davor = bitten.filter((b) => b.conversationId === a.conversationId && b.id < a.id).pop();
    return {
      messageId: a.id, conversationId: a.conversationId,
      aufgabe: (davor?.content ?? "").slice(0, 600),
      schritte: werkzeugSchritte(a).map((s) => ({ tool: s.tool, input: s.input, ok: s.ok })),
      bewertung: urteil.get(a.id),
    };
  });
}

function destillPrompt(g: Gruppe): string {
  const beispiele = g.laeufe.slice(0, 5).map((l, i) =>
    `Lauf ${i + 1}\nAufgabe: ${ohneGeheimnisse(l.aufgabe).slice(0, 400)}\nSchritte: ` +
    l.schritte.slice(0, 25).map((s) => `${s.tool}${s.ok ? "" : " (fehlgeschlagen)"}`).join(" → ")).join("\n\n");
  return `Du verdichtest wiederholte, erfolgreiche Arbeitsabläufe eines Assistenten zu einem wiederverwendbaren Skill.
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
  const s = await legeEntwurfAn({ ...a, herkunft: "destilliert", quelle: { signatur: g.signatur, laeufe: g.laeufe.map((l) => l.messageId).slice(0, 20) } });
  return s.name;
}

export type PflegeErgebnis = { laeufe: number; neu: string[]; befoerdert: string[]; zurueck: string[]; schwach: string[] };

/** Taeglich aus der Konsolidierung; auch per Knopf im Dashboard. */
export async function skillPflege(opts: { hoechstensNeu?: number } = {}): Promise<PflegeErgebnis> {
  const laeufe = await ladeLaeufe();
  const erg: PflegeErgebnis = { laeufe: laeufe.length, neu: [], befoerdert: [], zurueck: [], schwach: [] };
  const alle = await db.select().from(skillsTable).limit(500);

  // 1. Bilanz, Probe, Verfall
  const b = bilanzen(laeufe);
  for (const s of alle) {
    if (s.status !== "aktiv" && s.status !== "probe") continue;
    const x = b.get(s.name) ?? { erfolge: 0, fehlschlaege: 0 };
    const naechst = naechsterStatus(s.status, x);
    const markiert = s.status === "aktiv" && schwach(x);
    await db.update(skillsTable).set({
      erfolge: x.erfolge, fehlschlaege: x.fehlschlaege, updatedAt: new Date(),
      ...(naechst ? { status: naechst } : {}),
      ...(markiert ? { warnungen: [...new Set([...(s.warnungen ?? []), "schwache Erfolgsquote"])] } : {}),
    }).where(eq(skillsTable.id, s.id));
    if (naechst === "aktiv") {
      await pool.query("UPDATE lukas_skills SET status='archiviert' WHERE name=$1 AND status='aktiv' AND id<>$2", [s.name, s.id]);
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
