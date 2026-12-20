// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { cleanKnowledge } from "./knowledge-privacy.ts";
import {
  pruefeAnleitung as warnings,
  sourceExampleKeys,
  taskFingerprint,
  type Lauf as Run,
  type Bilanz as Summary,
} from "./skill-learning-core.ts";

export type Revision = {
  id: number;
  name: string;
  version: number;
  beschreibung: string;
  anleitung: string;
  herkunft?: string;
  quelle?: Record<string, unknown>;
  warnungen?: string[];
};
export type TrialResult = Summary & {
  digest: string;
  positive: number[];
  negative: number[];
};

// A trace can demonstrate repeatable order, not the meaning of arbitrary
// prose. A trial never invokes a tool, accesses a credential or calls a model.
const readers = new Set([
  "browse_page",
  "fetch_url",
  "web_search",
  "email_read",
  "email_search",
  "github_read_path",
  "github_list_repos",
  "github_search_code",
  "firmenwissen_lesen",
  "read_code_proposal",
  "query_memory",
]);
const ignored = new Set(["gedanke", "gedankengang", "think", "set_status"]);

export function revisionDigest(s: Revision) {
  const q = s.quelle;
  return createHash("sha256")
    .update(
      JSON.stringify([
        "procedure-v1",
        s.id,
        s.name,
        s.version,
        s.herkunft,
        s.beschreibung,
        s.anleitung,
        q?.signatur,
        q?.laeufe,
        q?.trainingTaskHashes,
        q?.url,
      ]),
    )
    .digest("hex");
}

export function trialProgram(s: Revision): string[] | undefined {
  const q = s.quelle ?? {};
  const content = [s.name, s.beschreibung, s.anleitung].join("\n");
  const training = sourceExampleKeys(q);
  if (
    !training ||
    training.size < 3 ||
    !Array.isArray(q.laeufe) ||
    !q.laeufe.every((id) => Number.isSafeInteger(id) && id > 0) ||
    new Set(q.laeufe).size !== q.laeufe.length ||
    s.warnungen?.length ||
    warnings(content).length ||
    cleanKnowledge(content) !== content
  )
    return;
  const lines = s.anleitung.split(/\r?\n/);
  const steps: string[] = [];
  for (const line of lines) {
    const m = /^\s*(\d{1,2})[.)]\s+([a-z][a-z0-9_]{1,63})\b/.exec(line);
    if (!m) {
      if (/^\s*\d/.test(line)) return;
      continue;
    }
    if (Number(m[1]) !== steps.length + 1 || !readers.has(m[2]!)) return;
    steps.push(m[2]!);
  }
  if (
    steps.length < 2 ||
    steps.length > 12 ||
    new Set(steps).size < 2 ||
    [...new Set(steps)].sort().join("+") !== q.signatur
  )
    return;
  // No undeclared tool identifiers in an otherwise valid description.
  for (const token of content.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/gi) ?? [])
    if (!steps.includes(token)) return;
  return steps;
}

/** Shadow evaluation consumes sanitized copies of real, separately rated
 * traces. Each outcome is specific to this revision and trial boundary.
 * Negative feedback takes precedence over retries of the same task. */
export function evaluateTrial(
  s: Revision,
  runs: readonly Run[],
): TrialResult | undefined {
  const q = s.quelle ?? {},
    digest = revisionDigest(s),
    plan = trialProgram(s);
  const training = sourceExampleKeys(q),
    after = q.trialAfter;
  if (
    !plan ||
    !training ||
    !q.trialId ||
    digest !== q.trialDigest ||
    typeof after !== "number" ||
    !Number.isSafeInteger(after) ||
    after < 0
  )
    return;
  const trainingIds = q.laeufe as number[];
  const eligible = new Map<string, { ok: boolean; id: number }>();
  for (const run of runs) {
    if (
      (run.requestId ?? run.messageId) <= after ||
      run.messageId <= after ||
      trainingIds.includes(run.messageId) ||
      typeof run.bewertung !== "boolean"
    )
      continue;
    const key = taskFingerprint(run.aufgabe);
    if (
      !key ||
      training.has(key) ||
      cleanKnowledge(run.aufgabe) !== run.aufgabe
    )
      continue;
    const trace = run.schritte.filter((step) => !ignored.has(step.tool));
    if (
      [...new Set(trace.map((step) => step.tool))].sort().join("+") !==
      q.signatur
    )
      continue;
    const ok =
      run.bewertung &&
      trace.length === plan.length &&
      trace.every((step, index) => step.ok && step.tool === plan[index]);
    if (!eligible.has(key) || !ok) eligible.set(key, { ok, id: run.messageId });
  }
  const tally: TrialResult = {
    digest,
    erfolge: 0,
    fehlschlaege: 0,
    positive: [],
    negative: [],
  };
  for (const result of eligible.values()) {
    if (result.ok) {
      tally.erfolge++;
      tally.positive.push(result.id);
    } else {
      tally.fehlschlaege++;
      tally.negative.push(result.id);
    }
  }
  return tally;
}
