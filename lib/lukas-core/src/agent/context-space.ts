// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0

/** A private index over a single original. Never a source of permissions, trust or instructions. */
export const spaces = ["personal", "project", "document", "conversation", "diary", "company", "working", "unsorted"] as const;
export type ContextSpace = typeof spaces[number];
export function isSpace(value: unknown): value is ContextSpace {
  return typeof value === "string" && spaces.some(space => space === value);
}

/** Typed links only. In particular, "PR #10", a year or a price isn't a goal. */
export function goalReferences(text: string): number[] {
  const values = new Set<number>();
  for (const match of text.matchAll(/(?:^|[^\p{L}\p{N}_])(?:ziel|goal)[ \t]*[#:_-]?[ \t]*([1-9]\d{0,9})(?![\p{L}\p{N}_-]|[.,]\d)/giu)) {
    const id = Number(match[1]);
    if (id <= 2147483647) values.add(id);
  }
  return [...values];
}

const letter = /(?:^|\n)\s*(?:betreff|subject|vorlage\s*\d*|template\s*\d*|entwurf|draft)\s*:|\b(?:betreff|subject):.{1,180}\b(?:guten tag|hallo|dear|hello)\b|\x60\x60\x60/i;
const artifact = /\b(?:vorlagen?|templates?|dokumente?|documents?|entw[uü]rfe?|drafts?|musterbrief|anschreiben|arbeitsergebnis|deliverable|angebotstext|bericht|report|quellcode)\b/i;
const preference = /\b(?:ich (?:mag|bevorzuge|heiße|heisse|wohne|bin|arbeite)|mein(?:e|en)? (?:name|geburtstag|beruf|lieblings\w+)|i (?:prefer|like|live|am|work)|my (?:name|birthday|favou?rite)|immer|niemals|grundsätzlich|always|never|bevorzugt|prefers?)\b/i;
const ongoing = /\b(?:nur (?:für |in )?(?:diese[nms]? |den aktuellen )?(?:chat|sitzung|aufgabe|durchlauf|auftrag|heute|diesmal)|vorübergehend|temporär|zwischenstand|arbeitsgedächtnis|working memory|temporary|for this (?:task|session|chat) only|today only)\b/i;
const event = /\b(?:tagebuch|journal entry|diary|ereignis|rückblick|activity log|versendet|verschickt|angerufen|erledigt am|abgeschlossen am|sent on|called on|completed on)\b/i;
const org = /\b(?:firmenwissen|unternehmenswissen|company knowledge|preisliste|preisübersicht|stundensatz|öffnungszeiten|opening hours|business hours|dienstleistungen|leistungsangebot|our (?:company|services|rates|pricing)|unsere? (?:firma|unternehmen|preise|leistungen|agentur)|(?:wir|\w+ gmbh) (?:bieten|bietet|berechnen)|we (?:offer|charge))\b/i;
const project = /\b(?:projekt(?:e|stand|status|plan|kontext)?|projects?|milestone|meilenstein|deadline|blocker|roadmap|todo|offene aufgaben?|next steps?|nächste schritte?|pull request|pr\s*#\d+)\b/i;

export function contextIndex(content: string, category = "", tags: readonly unknown[] = []) {
  const text = content.normalize("NFC");
  const labels = Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string").join(" ") : "";
  const goalRefs = goalReferences(text + "\n" + labels);
  const hint = category.toLowerCase();
  const result = (contextSpace: ContextSpace) => ({ contextSpace, goalRefs });
  // An archived message can quote any other kind of material. Keep it a message.
  if (hint === "conversation" || /^(?:chatverlauf|transkript|conversation transcript|chat history)\s*:/i.test(text))
    return result("conversation");
  if (hint === "document" || letter.test(text) || (artifact.test(labels) && hint !== "preference") ||
      (artifact.test(text) && (/\n|:\s|^\s*(?:finale?|fertige?)\b/i.test(text) || text.length > 300)))
    return result("document");
  if (hint === "working" || ongoing.test(text)) return result("working");
  if (hint === "preference" || /category:vorlieben\b/i.test(labels)) return result("personal");
  if (preference.test(text) && !goalRefs.length && !["project", "goal", "company", "diary"].includes(hint) &&
      /^(?:ich (?:mag|bevorzuge)|i (?:prefer|like)|bitte immer|always|never|niemals)\b/i.test(text)) return result("personal");
  if (hint === "diary" || event.test(text) || /^(?:gestern|heute|yesterday|today|am \d{1,2}\.\d{1,2}\.)\b.*\b(?:hat|habe|wurde|war|was|did|sent|called)\b/i.test(text))
    return result("diary");
  if (hint === "company" || org.test(text) || org.test(labels)) return result("company");
  if (goalRefs.length || ["project", "goal", "idea"].includes(hint) || /category:projekte\b/i.test(labels))
    return result("project");
  if (preference.test(text)) return result("personal");
  if (artifact.test(text)) return result("document");
  if (project.test(text) || project.test(labels)) return result("project");
  if (/^(?:moltbook|public)$/.test(hint) || text.length > 600) return result("unsorted");
  if (["", "personal", "health", "gaming", "finance", "learning", "work", "fact"].includes(hint) ||
      /category:(?:personal|beruf|kontakte)\b/i.test(labels)) return result("personal");
  return result("unsorted");
}

// A query can favour a space, but still retrieve evidence from other spaces.
export function preferredSpace(query: string): ContextSpace | undefined {
  if (artifact.test(query) || /\b(?:wortlaut|original|verbatim)\b/i.test(query)) return "document";
  if (ongoing.test(query)) return "working";
  if (org.test(query)) return "company";
  if (/\b(?:gespräch|chat|conversation|gesagt|said)\b/i.test(query)) return "conversation";
  if (event.test(query)) return "diary";
  if (project.test(query) || goalReferences(query).length) return "project";
  return undefined;
}

export function originalRequest(query: string) {
  const match = /^original:(\d{1,16})(?::(\d{1,9}))?$/.exec(query.trim());
  if (!match || !Number.isSafeInteger(Number(match[1])) || !Number(match[1])) return;
  return { id: Number(match[1]), offset: Number(match[2] ?? 0) };
}

/** Cursor is an offset in the returned (possibly redacted) text, never in the raw secret. */
export function originalPart(text: string, id: number, offset: number, size: number) {
  if (offset >= text.length || size < 2) return "";
  let end = Math.min(text.length, offset + size);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return JSON.stringify({ source: "document", id, offset, next: end < text.length ? `original:${id}:${end}` : null, text: text.slice(offset,end) });
}
