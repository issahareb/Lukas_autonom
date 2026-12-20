// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

export type HoldReceipt = { accountRef: string; spendAttemptId: string; heldMicros: number };
export type CaptureHold = (hold: HoldReceipt) => void;

/** Never use credentials as an account identifier or convert a bigint ID to a float. */
export function holdReceipt(account: string, row: {id:string; reserved_microusd:string}): HoldReceipt {
  const heldMicros = Number(row.reserved_microusd);
  if (!Number.isSafeInteger(heldMicros) || heldMicros <= 0 || !/^\d+$/.test(row.id))
    throw Error("Invalid spend reservation receipt");
  return {
    accountRef:createHash("sha256").update("spend-account:"+account).digest("hex"),
    spendAttemptId:row.id, heldMicros,
  };
}
