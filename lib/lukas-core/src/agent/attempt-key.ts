// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { aktionsFingerabdruck as actionFingerprint } from "./action-ledger.ts";
import { toolArguments } from "./strict-json.ts";

/** For per-turn duplicate detection only. Never use as authorization.
 * Sort object keys, retain array order, meaning of strings, and malformed
 * input identity. Store no raw arguments or secrets in the history map.
 */
export function attemptKey(call: {name: string; arguments: string}): string {
  const input = toolArguments(call.arguments);
  if (input) {
    try {
      return actionFingerprint(call.name, input);
    } catch (error) {
      // A very deep tree can exceed the recursive canonicalizer's stack.
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return actionFingerprint(call.name, call.arguments);
}
