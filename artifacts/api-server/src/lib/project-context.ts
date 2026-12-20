// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { allReferencesPresent } from "@workspace/lukas-core/agent/work-references";
import { projekteImText, projektKontext } from "./project-aliases";
import { boundedMemory, memoryExcerpt, grundform, queryWords, relevantEnough } from "./memory-relevance";

type Treffer = { kind: string; id: number; text: string; observedAt?: Date };
const generic = new Set(["angabe", "angaben", "herr", "herrn", "frau", "wann", "womit", "worauf", "woran", "wieviel", "name", "namen"]);
const partial = "[Teiltreffer im Wortlaut. Prüfe, ob die Quelle genau die gesuchte Angabe für diese Person oder Sache belegt. Fehlende Fakten offenlassen.]";

/** A related record may match the subject but answer a different question.
 * Never hide relevant context or claim an answer is unknown solely because
 * of spelling. Synonyms and multi-source answers remain possible. */
function needsCaution(question: string, hits: Treffer[]) {
  if (!hits.length || !question.includes("?") || /\b(?:und|oder|vergleiche)\b/i.test(question)) return false;
  const normalized = question.normalize("NFC");
  // List questions explicitly ask for an aggregate across records. A
  // single note is not expected to repeat the requested category name.
  if (/^welche(?:n|r)?\s+\p{L}+(?:en|er|e)\s+(?:haben|hatten|sind|waren|wollen|können|gab es)\b/iu.test(normalized.trim())) return false;
  const meaningful = new Set(queryWords(normalized).filter(w => !generic.has(w)));
  const nouns = [...new Set((normalized.match(/(?<![\p{L}\p{N}])\p{Lu}\p{L}{2,}/gu) ?? [])
    .map(w => w.toLocaleLowerCase("de")).filter(w => meaningful.has(w)))];
  if (nouns.length < 2 || nouns.length > 5) return false;
  return !hits.some(hit => {
    const body = hit.text.replace(/^\[[^\]]*\]\s*/,"").slice(0,1400);
    const words: string[] = body.normalize("NFC").toLocaleLowerCase("de").match(/[\p{L}\p{N}]+/gu) ?? [];
    const forms = new Set(words.flatMap(w => [w, grundform(w)]));
    return nouns.every(noun => {
      const root = grundform(noun);
      return forms.has(noun) || forms.has(root) || forms.has(noun + "s") ||
        (root.length >= 4 && words.some(w => w.endsWith(root) || (root.length >= 5 && w.startsWith(root))));
    });
  });
}
type Bereich = "Zustand" | "Aufgaben und Blocker" | "Technik und Artefakte" | "Entscheidungen" | "Weitere Quellen";
const REIHENFOLGE: Bereich[] = ["Zustand", "Aufgaben und Blocker", "Technik und Artefakte", "Entscheidungen", "Weitere Quellen"];
function bereich(text: string): Bereich {
  if (/\b(blocked.by|blockiert|blocker|has.task|aufgabe|offen|todo|freigabe|has.approval)\b/i.test(text)) return "Aufgaben und Blocker";
  if (/\b(has.decision|entscheidungen?|beschlossen|supersedes|ersetzt)\b/i.test(text)) return "Entscheidungen";
  if (/\b(repository|repo|domain|hosting|deployed.on|uses.technology|has.artifact|artefakt|datei|technologie|technisch\w*|aufgebaut|architektur|nutzt|verwendet)\b/i.test(text)) return "Technik und Artefakte";
  if (/\b(zustand|status|fortschritt|recent.change|geaendert|geändert|erledigt|abgeschlossen|deploy)\b/i.test(text)) return "Zustand";
  return "Weitere Quellen";
}

/** A bounded view of existing canonical-memory hits. No separate project store,
 * no inferred completion, and no traversal through an owner's other projects. */
export function projektGedachtnis(query: string, hits: Treffer[], maxChars = 6000): string {
  const packed = renderEvidence(query, hits, maxChars);
  if (!packed || allReferencesPresent(query, packed)) return packed;
  // Only the visible excerpts can substantiate a comparison. Never introduce
  // request text or a new ID into this instruction.
  const gap = "[Referenzen fehlen im sichtbaren Auszug. Vorgänge getrennt prüfen. Fehlende Zuordnungen offenlassen.]";
  const room = maxChars - gap.length - 1;
  if (room < 1) return "";
  return [gap, renderEvidence(query, hits, room)].filter(Boolean).join("\n");
}

function renderEvidence(query: string, hits: Treffer[], maxChars: number) {
  const projects = projekteImText(query);
  if (!projects.length) {
    // A hit dropped by the character budget cannot substantiate the visible
    // answer. Only evaluate evidence the model will actually receive.
    const excerpts = hits.map(hit => ({...hit, text: memoryExcerpt(query, hit.text)}));
    const packed = boundedMemory(excerpts, maxChars);
    const visible = excerpts.filter(hit => packed.includes("- " + hit.text));
    if (packed && needsCaution(query, visible)) {
      const room = maxChars - partial.length - 1;
      const warned = boundedMemory(visible, room);
      if (warned) return partial + "\n" + warned;
      if (room >= 256 && visible.length)
        return partial + "\n- " + memoryExcerpt(query, visible[0].text, room - 2);
    }
    return packed;
  }
  const ids = new Set(projects.map(p => p.id));
  const matching = hits.filter(h => projekteImText(h.text).some(p => ids.has(p.id)));
  const priority = bereich(query);
  const order = priority === "Weitere Quellen" ? REIHENFOLGE : [priority, ...REIHENFOLGE.filter(b => b !== priority)];
  let pack = projektKontext(query) + "\n[Projektkontext: gespeicherte Quellen, kein geprüfter Live-Status. Fehlende Angaben bleiben unbekannt.]";
  const used = new Set<Treffer>();
  const packLimit = Math.min(3000, maxChars);
  for (const b of order) {
    const rows = matching.filter(h => bereich(h.text) === b);
    let heading = false;
    for (const h of rows) {
      const date = h.observedAt instanceof Date && Number.isFinite(h.observedAt.getTime()) ? `; Stand ${h.observedAt.toISOString()}` : "";
      const source = `[${h.kind} #${h.id}${date}] `;
      const excerpt = memoryExcerpt(query, h.text, 950);
      const line = `${heading ? "" : "\n" + b + ":"}\n- ${source}${excerpt}`;
      if (pack.length + line.length > packLimit) continue;
      pack += line; heading = true; used.add(h);
    }
  }
  if (!used.size) pack += "\nKeine passende gespeicherte Quelle im Abruf. Kein belegter Zustand oder Fortschritt.";
  const rest = boundedMemory(hits.filter(h => !used.has(h) && relevantEnough(query, h.text)), Math.max(0, maxChars - pack.length - 1), query);
  return [pack, rest].filter(Boolean).join("\n").slice(0, maxChars);
}
