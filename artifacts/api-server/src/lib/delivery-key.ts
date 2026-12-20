// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

// Preserve reservation keys created before the action ledger also covered email.
// This is a conservative duplicate lock. Approval always binds the full arguments.
export function deliveryKey(...parts: unknown[]): string {
  return createHash("sha256").update(parts.map(String).join(" ")).digest("hex").slice(0, 32);
}
