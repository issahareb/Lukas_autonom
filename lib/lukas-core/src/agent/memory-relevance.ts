// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
type Identitaeten = (text: string) => { id: string; titel: string; aliases: string[] }[];

// Generic instructions are not search terms. Personal names remain useful
// for personal questions; named-project queries enforce an identity check.
const STOP = new Set(`aber alle alles als also auch auf aus bei beim bitte das dass dem dann warum wieso weshalb wem wen welchem welchen man ihr ihre ihren ihrem ihrer seinen seinem seiner gab hatte hatten dein deine deinen deinem deiner den denn der des die dies diese diesen diesem dieser doch dort durch ein eine einem einen einer eines er es etwas für fuer gebe gibt habe haben hast hat hier ich ihm ihn im in ist ja kann keine kein mach mein meine meinem meinen meiner mit nach nicht noch nur oder ohne schon sein seine sich sie sind so soll suche suchen gespeicherten gedächtnis gedaechtnis über ueber und uns unser unsere unseren unserem unserer vom von vor war was welche welcher welches wenn wer wie wir wissen wo zu zum zur zusammen projekt projekte information informationen belege belegten nenne originalauszüge fakten bekannte website webseite domain repository`.split(/\s+/));

export function queryWords(query: string): string[] {
  return [...new Set(query.normalize("NFC").toLocaleLowerCase("de").split(/[^\p{L}\p{N}]+/u)
    .filter(w => w.length > 2 && !STOP.has(w)))].slice(0, 24);
}

/*
 * Woerter, die fast in jeder Frage stehen koennen ("kostet", "wann", "muss").
 * Sie zaehlen halb und reichen allein nie fuer einen Treffer: "Was kostet ein
 * Flug nach Tokio?" darf nicht die Preisliste fuer Landingpages liefern, nur
 * weil dort auch "kostet" steht.
 */
const GENERISCH = new Set(`bis wann muss musst müssen muessen werden wird wurde wurden kostet kosten kostete teuer günstig guenstig heißt heisst heißen macht machen gemacht gibt geben neue neuen neues erste ersten immer darf dürfen duerfen sollen sollte lange viel viele herr herrn frau gerade wieder`.split(/\s+/));

// Leichte deutsche Grundform: Endungen ab, Umlaute bleiben. Kein Woerterbuch.
const ENDUNGEN = ["ierten", "innen", "ungen", "ierte", "iert", "heit", "keit", "ung", "in", "en", "er", "es", "em", "e", "n", "s", "t"];
export function grundform(wort: string): string {
  // Ein einzelner Endbuchstabe faellt erst ab einem Stamm von 5 Zeichen weg:
  // sonst wird "Betreibers Hund" zu "Betreiber" und jede Erinnerung ueber Betreiber passt.
  for (const e of ENDUNGEN) if (wort.length - e.length >= (e.length === 1 ? 5 : 4) && wort.endsWith(e)) return wort.slice(0, -e.length);
  return wort;
}

/** 1 = gleiches Wort oder gleiche Grundform, 0.8 = Teil eines zusammengesetzten Worts, 0 = nichts. */
function wortTreffer(w: string, tokens: Set<string>, formen: Set<string>): number {
  if (tokens.has(w)) return 1;
  const g = grundform(w);
  if (formen.has(g)) return 1;
  for (const t of tokens) {
    if (t.length < 4) continue;
    // Hauptkonkurrent enthaelt Konkurrent; Quartalsziel enthaelt Quartal.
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
 * SELTENHEIT (wie IDF bei BM25).
 *
 * Ohne sie zaehlt "Anna" in "Wann trifft Anna ihren Mentor?" so viel wie
 * "Mentor". Nach einem Jahr steht "Anna" aber in hundert Notizen und "Mentor"
 * in einer; die Notiz ueber den Mentor ging im Alltagsrauschen unter. Die
 * Gewichte werden pro Frage aus den Kandidaten berechnet, die die Suche
 * ohnehin geladen hat — kein Index, kein globaler Zustand.
 */
export function seltenheit(query: string, texte: readonly string[]): (wort: string) => number {
  const words = queryWords(query);
  const df = new Map(words.map(w => [w, 0]));
  for (const text of texte) {
    const { tokens, formen } = zerlege(text);
    for (const w of words) if (wortTreffer(w, tokens, formen) > 0) df.set(w, df.get(w)! + 1);
  }
  const n = texte.length;
  // Ein Wort, das in keinem Kandidaten steht, unterscheidet nichts: neutral (1).
  // Mit Hoechstgewicht blaehte es nur den Nenner auf und drueckte bei wenigen
  // Notizen einen richtigen Treffer unter die Schwelle.
  return (w: string) => (df.get(w) ? Math.log((n + 1) / (df.get(w)! + 1)) + 1 : 1);
}

export function lexicalRelevance(query: string, text: string, projekteImText: Identitaeten = () => [], gewichtung?: (wort: string) => number): number {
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
  if (inhalt.length >= 2 && ((keywords && matched.length < 2) || ownerOnly)) return 0;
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
  return Math.max(lex, project ? 0.9 : 0);
}

export function relevantEnough(query: string, text: string, semantic = 0, identitaeten?: Identitaeten): boolean {
  // Semantic matches must be strong. One generic overlapping word in a long
  // instruction is insufficient; an explicit project identity always matches.
  const lex = lexicalRelevance(query, text, identitaeten);
  return lex >= 0.18 || semantic >= 0.72;
}

export function boundedMemory(hits: Array<{ text: string }>, maxChars = 6000): string {
  const lines: string[] = [];
  let used = 0;
  for (const hit of hits) {
    const line = hit.text.length > 1400 ? hit.text.slice(0, 1400) + " … [Auszug; Original bei Bedarf gezielt nachladen]" : hit.text;
    if (used + line.length + 3 > maxChars) continue;
    lines.push(`- ${line}`); used += line.length + 3;
  }
  return lines.join("\n");
}

// Der Speicheradapter liefert ausschließlich bereits autorisierte Kandidaten.
// Keine globale Datenbank, kein kontoübergreifender Cache.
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
