// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libProjectContextMessages as localizedCopy } from "../locales/de";
import { allReferencesPresent } from "@workspace/lukas-core/agent/work-references";
import { projekteImText as projectsInText, projektKontext as projectContext } from "./project-aliases";
import { boundedMemory, memoryExcerpt, grundform as stem, queryWords, relevantEnough } from "./memory-relevance";

type Hits = { kind: string; id: number; text: string; observedAt?: Date };
const generic = new Set(["angabe", "angaben", "herr", "herrn", "frau", "wann", "womit", "worauf", "woran", "wieviel", "name", "namen"]);
const partial = localizedCopy.partialSubstantialHitsCheckThatSource;

/** A related record may match the subject but answer a different question.
 * Never hide relevant context or claim an answer is unknown solely because
 * of spelling. Synonyms and multi-source answers remain possible. */
function needsCaution(question: string, hits: Hits[]) {
  if (!hits.length || !question.includes("?") || /\b(?:und|oder|vergleiche)\b/i.test(question)) return false;
  const normalized = question.normalize("NFC");
  // In a short property question an observation about the subject alone
  // cannot support the requested property. Retain the excerpt with a warning.
  const predicate = /^(?:(?:[Ww]orauf|[Ww]ofür|[Ww]ie|[Ww]hat)\s+)?(?:[Ii]st|[Ii]s)\s+(\p{Lu}[\p{L}’-]{2,})\s+(\p{Ll}{4,})(?:\s+to)?\s*\?$/u.exec(normalized.trim());
  if (predicate) {
    const required=predicate.slice(1).map(w=>w.toLowerCase());
    return !hits.some(hit=>{
      const words=new Set(hit.text.replace(/^\[[^\]]*\]\s*/,"").normalize("NFC").toLowerCase().match(/[\p{L}’-]+/gu)??[]);
      return required.every(w=>words.has(w));
    });
  }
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
    const forms = new Set(words.flatMap(w => [w, stem(w)]));
    return nouns.every(noun => {
      const root = stem(noun);
      return forms.has(noun) || forms.has(root) || forms.has(noun + "s") ||
        (root.length >= 4 && words.some(w => w.endsWith(root) || (root.length >= 5 && w.startsWith(root))));
    });
  });
}
type Area = "Zustand" | "Aufgaben und Blocker" | "Technik und Artefakte" | "Entscheidungen" | "Weitere Quellen";
const ORDER: Area[] = ["Zustand", localizedCopy.orderTasksBlockers, localizedCopy.orderTechniqueArtifacts, "Entscheidungen", localizedCopy.orderOtherSources];
function area(text: string): Area {
  if (/\b(blocked.by|blockiert|blocker|has.task|aufgabe|offen|todo|freigabe|has.approval)\b/i.test(text)) return localizedCopy.orderTasksBlockers;
  if (/\b(has.decision|entscheidungen?|beschlossen|supersedes|ersetzt)\b/i.test(text)) return "Entscheidungen";
  if (/\b(repository|repo|domain|hosting|deployed.on|uses.technology|has.artifact|artefakt|datei|technologie|technisch\w*|aufgebaut|architektur|nutzt|verwendet)\b/i.test(text)) return localizedCopy.orderTechniqueArtifacts;
  if (/\b(zustand|status|fortschritt|recent.change|geaendert|geändert|erledigt|abgeschlossen|deploy)\b/i.test(text)) return "Zustand";
  return localizedCopy.orderOtherSources;
}

/** A bounded view of existing canonical-memory hits. No separate project store,
 * no inferred completion, and no traversal through an owner's other projects. */
function projectMemory(query: string, hits: Hits[], maxChars = 6000): string {
  const packed = renderEvidence(query, hits, maxChars);
  if (!packed || allReferencesPresent(query, packed)) return packed;
  // Only the visible excerpts can substantiate a comparison. Never introduce
  // request text or a new ID into this instruction.
  const gap = localizedCopy.gapProjectMemoryReferencesAreMissingVisibleExtract;
  const room = maxChars - gap.length - 1;
  if (room < 1) return "";
  return [gap, renderEvidence(query, hits, room)].filter(Boolean).join("\n");
}

function renderEvidence(query: string, hits: Hits[], maxChars: number) {
  const projects = projectsInText(query);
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
  const matching = hits.filter(h => projectsInText(h.text).some(p => ids.has(p.id)));
  const priority = area(query);
  const order = priority === localizedCopy.moreSources ? ORDER : [priority, ...ORDER.filter(b => b !== priority)];
  let pack = projectContext(query) + localizedCopy.packRenderEvidenceProjectContextStoredSourcesNo;
  const used = new Set<Hits>();
  const packLimit = Math.min(3000, maxChars);
  for (const b of order) {
    const rows = matching.filter(h => area(h.text) === b);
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
  if (!used.size) pack += localizedCopy.renderEvidenceNoSuitableStoredSourceCall;
  const rest = boundedMemory(hits.filter(h => !used.has(h) && relevantEnough(query, h.text)), Math.max(0, maxChars - pack.length - 1), query);
  return [pack, rest].filter(Boolean).join("\n").slice(0, maxChars);
}

// Preserve the existing module API for consumers.
export { projectMemory as projektGedachtnis };
