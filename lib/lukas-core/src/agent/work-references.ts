// SPDX-License-Identifier: AGPL-3.0-only
/** Exact typed references for retrieval only. They are never authority to
 * access a repository. A bare date or number is not a work item. */
export type WorkReference = { kind: "pull" | "issue"; number: string; repository?: string };

export function workReferences(text: string): WorkReference[] {
  // Every valid identifier below includes a non-zero ASCII digit.
  if (!/[1-9]/.test(text)) return [];
  const values: WorkReference[] = [];
  const pattern = /(?<![\p{L}\p{N}_./@:-])(?:(?:https?:\/\/)?github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/(pull|issues)\/|(?:\b(PR|pull[ -]request|issue)\b[\t ]{0,6}(?:(?:nr|no)\.?[\t ]{0,6})?(?:[#:-][\t ]{0,6})?))([1-9]\d{0,14})(?![\p{L}\p{N}_-]|\.\d)/giu;
  for (const match of text.matchAll(pattern)) {
    const tag = (match[2] ?? match[3]).toLowerCase();
    values.push({kind:tag.startsWith("issue") ? "issue" : "pull", number:match[4],
      ...(match[1] ? {repository:match[1].toLowerCase()} : {})});
  }
  // "PR 12 (https://github.com/x/y/pull/12)" is one qualified request.
  // Its short label must not make an unrelated repository eligible.
  const key = (v: WorkReference) => v.kind + ":" + v.number;
  const qualified = new Set(values.filter(v => v.repository).map(key));
  const distinct = new Map<string, WorkReference>();
  for (const ref of values) {
    if (!ref.repository && qualified.has(key(ref))) continue;
    distinct.set(key(ref) + ":" + (ref.repository ?? ""), ref);
  }
  return [...distinct.values()];
}

/** Comparisons may cite separate sources. Never match a prefix, a different
 * kind, or a different repo for an explicitly qualified URL. */
export function hasWorkReference(expected: readonly WorkReference[], text: string): boolean {
  if (!expected.length) return true;
  return workReferences(text).some(actual => expected.some(ref => matches(ref, actual)));
}

function matches(ref: WorkReference, actual: WorkReference) {
  return ref.kind === actual.kind && ref.number === actual.number &&
    (!ref.repository || ref.repository === actual.repository);
}

/** A ranked list of already authorised hits can contain many notes about the
 * same record. Reserve one position per requested identity before filling
 * the remaining positions by rank. No synthetic source or combined claim. */
export function prioritizeReferences<T extends {text: string}>(query: string, ranked: T[]): T[] {
  const remaining = new Set(workReferences(query).slice(0, 24));
  if (remaining.size < 2) return ranked;
  const leading: T[] = [], rest: T[] = [];
  for (const item of ranked) {
    let extra = false;
    if (remaining.size) {
      const actual = workReferences(item.text);
      for (const ref of remaining) {
        if (actual.some(v => matches(ref, v))) {
          remaining.delete(ref);
          extra = true;
        }
      }
    }
    (extra ? leading : rest).push(item);
  }
  return leading.concat(rest);
}

export function allReferencesPresent(query: string, visibleText: string): boolean {
  const expected = workReferences(query);
  if (!expected.length) return true;
  const visible = new Set<string>();
  for (const value of workReferences(visibleText)) {
    const prefix = value.kind + ":" + value.number + ":";
    visible.add(prefix);
    if (value.repository) visible.add(prefix + value.repository);
  }
  return expected.every(ref => visible.has(ref.kind + ":" + ref.number + ":" + (ref.repository ?? "")));
}
