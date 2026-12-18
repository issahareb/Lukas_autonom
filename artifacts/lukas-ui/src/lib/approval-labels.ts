// SPDX-License-Identifier: AGPL-3.0-only
import type { useT } from "./i18n";

type Translate = ReturnType<typeof useT>;

// Translate display labels only. The API still receives the original IDs,
// action names, tool names and argument values.
export function riskLabel(tier: string, t: Translate): string {
  switch (tier) {
    case "R0":
    case "R1": return t("harmlos");
    case "R2": return t("heikel");
    case "R3": return t("riskant");
    default: return tier;
  }
}

export function approvalLabel(status: string, t: Translate): string {
  switch (status) {
    case "pending": return t("offen");
    case "allowed": return t("erlaubt");
    case "denied": return t("abgelehnt");
    case "expired": return t("abgelaufen");
    case "used": return t("benutzt");
    default: return status;
  }
}

// The home feed omits conversationId. The server verifies scope on submission.
// An unknown tier is never advertised as suitable for a multi-call grant.
export function offersTaskApproval(item: { tool: string; riskTier: string; conversationId?: number | null }, feed = false): boolean {
  return ["R0", "R1", "R2"].includes(item.riskTier)
    && item.tool !== "mcp_call"
    && ((feed && !("conversationId" in item)) || (item.conversationId ?? 0) > 0);
}

export function approvalScope(t: Translate): string {
  return t("Für dieses Werkzeug in derselben Unterhaltung, auch bei anderen Argumenten. Standardmäßig bis zu 30 Minuten und 25 Aufrufe.");
}
