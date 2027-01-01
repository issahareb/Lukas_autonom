// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { OperationResult, Step } from "./browser";

// A complete trace attests to the actions performed, never their business outcome.
export function completedBrowserPlan(plan: readonly Step[], result: OperationResult): boolean {
  const steps = result?.schritte;
  return result?.ok === true && !result.fehler && plan.length > 0 &&
    Array.isArray(steps) && steps.length === plan.length &&
    plan.every((step, index) => {
      const actual = steps[index];
      return actual?.ok === true && actual.nummer === index + 1 &&
        actual.art === step.art && typeof actual.info === "string";
    });
}

/** The isolated service rejected the very first selector before dispatch.
 * A partial plan, an old untyped response or a timeout is never proof of this. */
export function ambiguousFirstTarget(plan: readonly Step[], result: OperationResult): boolean {
  const first = plan[0], log = result.schritte;
  return result.ok === false && !result.fehler && !result.uebernommen && !result.einzeln &&
    !!first && ["klicke", "tippe", "waehle"].includes(first.art) &&
    Array.isArray(log) && log.length === 1 && log[0]?.nummer === 1 && log[0].art === first.art &&
    log[0].ok === false && log[0].reason === "ambiguous_target";
}

/** Only field metadata from the last successful observation, never body text. */
export function hasApplicationQuestion(fields: unknown): boolean {
  return Array.isArray(fields) && fields.slice(0, 100).some(field =>
    typeof field === "string" && /^textarea(?::textarea)?\s/i.test(field) &&
    /motivation|cover[-_ ]?letter|essay|why[-_ ]?(?:you|us|join|apply)|project[-_ ]?description|projektbeschreibung|begr[uü]nd|anschreiben/i.test(field.slice(0, 180)));
}
