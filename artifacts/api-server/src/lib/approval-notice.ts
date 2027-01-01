// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

// Never forward a custom tool name, preview, address, account ID or credential.
// This identifies an exact request. It cannot authorize an action.
const kinds = new Map([
  ["ruf_an","call"], ["plane_rueckruf","call"], ["email_send","mail"], ["send_sms","sms"],
  ["browser_do","browser"], ["wallet","wallet"], ["execute_command","command"], ["execute_on_host","command"],
  ["create_subagent","agent"], ["skill_entwerfen","skill"], ["schedule_goal","plan"], ["plane_dauerauftrag","plan"],
  ["firmenwissen_speichern","knowledge"], ["mcp_call","connector"],
]);
export function approvalNotice(row: {
  id: number; tenantId: string; tool: string; argumentsHash: string; createdAt: Date; policyRevision: string | null;
}) {
  const kind = kinds.get(row.tool) ?? "other";
  const hash = createHash("sha256").update(JSON.stringify([
    row.tenantId, row.id, row.createdAt.toISOString(), row.tool, row.argumentsHash, row.policyRevision,
  ])).digest("base64url");
  return [kind, row.id, hash].join(".");
}
