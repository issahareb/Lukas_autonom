// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
/** Never use credentials as an account identifier or convert a bigint ID to a float. */
export function holdReceipt(account, row) {
    const heldMicros = Number(row.reserved_microusd);
    if (!Number.isSafeInteger(heldMicros) || heldMicros <= 0 || !/^\d+$/.test(row.id))
        throw Error("Invalid spend reservation receipt");
    return {
        accountRef: createHash("sha256").update("spend-account:" + account).digest("hex"),
        spendAttemptId: row.id, heldMicros,
    };
}
