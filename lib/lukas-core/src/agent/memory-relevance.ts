// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { hasWorkReference, workReferences } from "./work-references";

type Identitaeten = (text: string) => { id: string; titel: string; aliases: string[] }[];

// Generic instructions are not search terms. Personal names remain useful
// for personal questions; named-project queries enforce an identity check.
const STOP = new Set(`aber alle alles als also auch auf aus bei beim bitte das dass dem dann warum wieso weshalb wem wen welchem welchen man ihr ihre ihren ihrem ihrer seinen seinem seiner gab hatte hatten dein deine deinen deinem deiner den denn der des die dies diese diesen diesem dieser doch dort durch ein eine einem einen einer eines er es etwas für fuer gebe gibt habe haben hast hat hier ich ihm ihn im in ist ja kann keine kein mach mein meine meinem meinen meiner mit nach nicht noch nur oder ohne schon sein seine sich sie sind so soll suche suchen gespeicherten gedächtnis gedaechtnis über ueber und uns unser unsere unseren unserem unserer vom von vor war was welche welcher welches wenn wer wie wir wissen wo zu zum zur zusammen projekt projekte information informationen belege belegten nenne originalauszüge fakten bekannte website webseite domain repository`.split(/\s+/));

// Limit English filler too. Keep names and terms such as "May" or "Will":
// either could identify a customer or a month.
const EN_FILLER = new Set("the and that this these those from for with what which when where who how does please tell about into have has are you your our was were would could can did any give find show".split(" "));

export function queryWords(query: string): string[] {
  const ids = workReferences(query).map(ref => ref.number);
  return [...new Set([...ids, ...query.normalize("NFC").toLocaleLowerCase("de").split(/[^\p{L}\p{N}]+/u)
    .filter(w => w.length > 2 && !STOP.has(w) && !EN_FILLER.has(w))])].slice(0, 24);
}

/*
 * They count half and never suffice for a hit alone: "What does a flight to Tokyo cost?" must not
 * provide the price list for landing pages, just because it says "costs".
 */
const GENERISCH = new Set(`bis wann muss musst müssen muessen werden wird wurde wurden kostet kosten kostete teuer günstig guenstig heißt heisst heißen macht machen gemacht gibt geben neue neuen neues erste ersten immer darf dürfen duerfen sollen sollte lange viel viele herr herrn frau gerade wieder`.split(/\s+/));

// Slight German basic form: endings off, umlaute remain. No woerterbuch.
const ENDUNGEN = ["ierten", "innen", "ungen", "ierte", "iert", "heit", "keit", "ung", "in", "en", "er", "es", "em", "e", "n", "s", "t"];
export function grundform(wort: string): string {
  // A single final letter will only disappear from a trunk of 5 characters: otherwise "Operators
  // Dog" will become "Operator" and any memory about Operator will fit.
  for (const e of ENDUNGEN) if (wort.length - e.length >= (e.length === 1 ? 5 : 4) && wort.endsWith(e)) return wort.slice(0, -e.length);
  return wort;
}

/** 1 = same word or same basic form, 0.8 = part of a compound word, 0 = nothing. */
function wortTreffer(w: string, tokens: Set<string>, formen: Set<string>): number {
  if (tokens.has(w)) return 1;
  const g = grundform(w);
  if (formen.has(g)) return 1;
  for (const t of tokens) {
    if (t.length < 4) continue;
    // Main competitor includes competiter; quarterly target includes quarter.
    if ((w.length >= 5 && t.includes(w)) || (g.length >= 5 && t.includes(g))) return 0.8;
    const tg = grundform(t);
    if (tg.length >= 5 && w.includes(tg)) return 0.8;
  }
  return 0;
}

const zerlege = (text: string) => {
  const tokens = new Set(text.normalize("NFC").toLocaleLowerCase("de").split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  return { tokens, formen: new Set([...tokens].map(grundform)) };
};

/*
 * Rarity (like IDF at BM25). Without her, Anna counts as much as Mentor in When does Anna meet her
 * mentor? But after a year, Anna is in a hundred notes and Mentor is in one; the note about the
 * mentor went down in the everyday noise. The weights are calculated per question from the
 * candidates that the search loaded anyway — no index, no global state.
 */
export function seltenheit(query: string, texte: readonly string[]): (wort: string) => number {
  const words = queryWords(query);
  const df = new Map(words.map(w => [w, 0]));
  for (const text of texte) {
    const { tokens, formen } = zerlege(text);
    for (const w of words) if (wortTreffer(w, tokens, formen) > 0) df.set(w, df.get(w)! + 1);
  }
  const n = texte.length;
  // A word that is not in any candidate does not distinguish anything: neutral (1). with maximum
  // weight it only inflated the denominator and imprinted on a few notes a real hit under the
  // threshold.
  return (w: string) => (df.get(w) ? Math.log((n + 1) / (df.get(w)! + 1)) + 1 : 1);
}

export function lexicalRelevance(query: string, text: string, projekteImText: Identitaeten = () => [], gewichtung?: (wort: string) => number): number {
  const refs = workReferences(query);
  if (!hasWorkReference(refs, text)) return 0;
  const words = queryWords(query);
  const { tokens, formen } = zerlege(text);
  const treffer = new Map(words.map(w => [w, wortTreffer(w, tokens, formen)] as const));
  const gewicht = (w: string) => (GENERISCH.has(w) ? 0.5 : 1) * (gewichtung?.(w) ?? 1);
  const inhalt = words.filter(w => !GENERISCH.has(w));
  // Short keyword searches often pair an entity with a requested property.
  // A single shared term is insufficient evidence in such a conjunction.
  const matched = inhalt.filter(w => (treffer.get(w) ?? 0) > 0);
  const keywords = query.trim().split(/\s+/u).length === inhalt.length;
  // A possessive identifies the owner, not the related person or object.
  const owner = /\b(\p{Lu}\p{L}+)[’'](?:s)?\s/iu.exec(query)?.[1]?.toLocaleLowerCase("de");
  const ownerOnly = owner && matched.length === 1 && matched[0] === owner;
  if (!refs.length && inhalt.length >= 2 && ((keywords && matched.length < 2) || ownerOnly)) return 0;
  const nurGenerisch = inhalt.length > 0 && !matched.length;
  const summe = words.reduce((s, w) => s + gewicht(w), 0);
  const lex = summe && !nurGenerisch ? words.reduce((s, w) => s + gewicht(w) * (treffer.get(w) ?? 0), 0) / summe : 0;
  const projects = projekteImText(query);
  const project = projects.some(p => projekteImText(text).some(t => t.id === p.id));
  if (projects.length && !project) {
    const identityWords = new Set(projects.flatMap(p => queryWords(p.titel + " " + p.aliases.join(" "))));
    // A shared city/industry is not project evidence. Comparisons can still
    // retrieve the other subject when multiple independent terms match.
    const independent = words.filter(w => !identityWords.has(w) && (treffer.get(w) ?? 0) > 0);
    if (independent.length < 2) return 0;
  }
  return Math.max(lex, project ? 0.9 : 0, refs.length ? 0.9 : 0);
}

export function relevantEnough(query: string, text: string, semantic = 0, identitaeten?: Identitaeten): boolean {
  // Semantic matches must be strong. One generic overlapping word in a long
  // instruction is insufficient; an explicit project identity always matches.
  if (!hasWorkReference(workReferences(query), text)) return false;
  const lex = lexicalRelevance(query, text, identitaeten);
  return lex >= 0.18 || (semantic >= 0.72 && (!identitaeten?.(query).length || lex > 0));
}

/** Show a contiguous source window near the highest density of distinct
 * query words. Always retain source labels and the ending (claim status,
 * attribution or a later correction). Offsets refer to the unmodified text. */
export function memoryExcerpt(query: string, text: string, limit = 1400): string {
  if (text.length <= limit) return text;
  const gap = " … [Auszug] … ";
  const lead = Math.min(180, Math.floor(limit / 5));
  const tail = Math.min(240, Math.floor(limit / 4));
  const width = limit - lead - tail - gap.length * 2;
  if (width < 80) return "";
  const words = new Set(queryWords(query).map(grundform));
  const focus = workReferences(query);
  let start = lead;
  let best = 0;
  // A sliding window gives each distinct term one vote. Repetition and
  // boilerplate cannot drown out a second term in a later passage.
  const queue: {word: string; pos: number}[] = [];
  let firstIndex = 0;
  const counts = new Map<string, number>();
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const word = grundform(m[0].normalize("NFC").toLocaleLowerCase("de"));
    if (!words.has(word)) continue;
    const pos = m.index!;
    while (firstIndex < queue.length && pos - queue[firstIndex].pos > width - 100) {
      const first = queue[firstIndex++];
      const n = counts.get(first.word)! - 1;
      if (n) counts.set(first.word,n); else counts.delete(first.word);
    }
    if (firstIndex > 128 && firstIndex * 2 > queue.length) {
      queue.splice(0, firstIndex);
      firstIndex = 0;
    }
    queue.push({word,pos});
    counts.set(word,(counts.get(word) ?? 0)+1);
    const candidate = Math.max(lead, Math.min(text.length - tail - width,
      Math.floor((queue[firstIndex].pos + pos - width) / 2)));
    const bonus = focus.length && focus.some(r => r.number === word) &&
      hasWorkReference(focus,text.slice(candidate,candidate+width)) ? words.size+1 : 0;
    if (counts.size + bonus >= best) { start = candidate; best = counts.size + bonus; }
  }
  const slice = (a: number,b: number) => {
    if (/[\uDC00-\uDFFF]/.test(text[a])) a++;
    if (/[\uD800-\uDBFF]/.test(text[b-1])) b--;
    return text.slice(a,b);
  };
  if (start === lead) return slice(0,limit-tail-gap.length) + gap + slice(text.length-tail,text.length);
  if (start + width === text.length-tail)
    return slice(0,lead) + gap + slice(text.length - (limit-lead-gap.length),text.length);
  return slice(0,lead) + gap + slice(start,start+width) + gap + slice(text.length-tail,text.length);
}

export function boundedMemory(hits: Array<{ text: string }>, maxChars = 6000, query = ""): string {
  const lines: string[] = [];
  let used = 0;
  for (const hit of hits) {
    const line = memoryExcerpt(query, hit.text);
    const size = line.length + 2 + Number(lines.length > 0);
    if (!line || used + size > maxChars) continue;
    lines.push("- " + line);
    used += size;
  }
  return lines.join("\n");
}

// The memory adapter only delivers already authorized candidates, no global database, no
// cross-account cache.
export async function sucheFreigegeben<T>(
  laden: () => Promise<readonly T[]>,
  bewerten: (treffer: T) => number,
  limit: number,
): Promise<T[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error("Invalid search limit");
  return (await laden()).map(treffer => ({ treffer, score: bewerten(treffer) }))
    .filter(x => Number.isFinite(x.score) && x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit).map(x => x.treffer);
}
