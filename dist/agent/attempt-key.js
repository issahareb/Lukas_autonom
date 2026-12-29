// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { actionFingerprint } from "./action-ledger.js";
import { toolArguments } from "./strict-json.js";
/** For per-turn duplicate detection only. Never use as authorization.
 * Sort object keys, retain array order, meaning of strings, and malformed
 * input identity. Store no raw arguments or secrets in the history map.
 */
export function attemptKey(call) {
    const input = toolArguments(call.arguments);
    if (input) {
        try {
            return actionFingerprint(call.name, input);
        }
        catch (error) {
            // A very deep tree can exceed the recursive canonicalizer's stack.
            if (!(error instanceof RangeError))
                throw error;
        }
    }
    return actionFingerprint(call.name, call.arguments);
}
