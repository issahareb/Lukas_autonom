// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { BedienErgebnis, Schritt } from "./browser";

// A complete trace attests to the actions performed, never their business outcome.
export function completedBrowserPlan(plan: readonly Schritt[], result: BedienErgebnis): boolean {
  const steps = result?.schritte;
  return result?.ok === true && !result.fehler && plan.length > 0 &&
    Array.isArray(steps) && steps.length === plan.length &&
    plan.every((step, index) => {
      const actual = steps[index];
      return actual?.ok === true && actual.nummer === index + 1 &&
        actual.art === step.art && typeof actual.info === "string";
    });
}
