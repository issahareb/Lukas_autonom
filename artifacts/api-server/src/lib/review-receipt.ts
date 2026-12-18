// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// This module is the only review check needed at application startup. Never
// import a model client, run a live probe or manufacture a success marker here.
import { pool } from "@workspace/db";

export const REVIEW_MARKER = "intelligence-2-qa-1";

/** The caller stops autonomous goal work on missing evidence or a DB error.
 * Existing receipts from the same probe revision stay valid across restarts. */
export async function requireReviewReceipt(): Promise<void> {
  const receipt = await pool.query(
    "SELECT 1 FROM lukas_review_checks WHERE marker=$1 AND passed_at IS NOT NULL",
    [REVIEW_MARKER],
  ).catch((error: unknown) => {
    // A fresh installation does not yet have the manual receipt table.
    if ((error as {code?: unknown} | null)?.code === "42P01") return {rowCount:0};
    throw error;
  });
  if (receipt.rowCount !== 1) {
    const error = new Error("No successful manual review check on record");
    error.name = "ReviewReceiptMissing";
    throw error;
  }
}
