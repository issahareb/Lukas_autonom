// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { approvals } from "@workspace/db";
import { classifyOutboundData } from "../../../../lib/lukas-core/src/agent/outbound-data.mjs";
import { DELICATE, fitsScope, scopeFrom } from "./browser-plan";
import { argumentsFromPreview, sessionGrantable } from "./policy";

type Row = Pick<typeof approvals.$inferSelect, "tool" | "riskTier" | "conversationId" | "connectorScope" | "argumentsPreview">;
export type ApprovalTraits = {
  /** The card may offer "always allow in this session". */
  sitzung: boolean;
  /** Money, contracts, access data, deleting: the app asks for Face ID as well. */
  heikel: boolean;
  /** The website a browser plan works on. */
  seite: string | null;
};

/** Each of these leaves the house exactly once and is read by a person before. */
const ONE_BY_ONE = new Set(["mcp_call", "email_send", "send_sms", "ruf_an", "plane_rueckruf", "firmenwissen_speichern"]);
const GRAVE_SERVICE = /pay|purchase|order|transfer|refund|invoice|budget|campaign|(?:^|_)ads?(?:_|$)|subscri|delete|remove|destroy|drop|cancel|password|secret|credential|token/i;
const GRAVE_VALUE = /"[\w-]*(?:budget|amount|betrag|price|preis|iban)[\w-]*"\s*:/i;

export function approvalTraits(row: Row): ApprovalTraits {
  const input = argumentsFromPreview(row.tool, row.argumentsPreview);
  const browser = row.tool === "browser_do", scope = browser ? scopeFrom(row.connectorScope) : null;
  const ordinary = !!input && classifyOutboundData(input) === "ordinary";
  const sitzung = ordinary && (row.conversationId ?? 0) > 0 && !ONE_BY_ONE.has(row.tool) &&
    (browser ? !!scope && fitsScope(input, scope) : row.riskTier !== "R3" && sessionGrantable(row.tool));

  let heikel = row.riskTier === "R3";
  if (browser) {
    // What a page is asked to do decides, not that a browser is used at all.
    const steps = Array.isArray(input?.schritte) ? input.schritte as Record<string, unknown>[] : [];
    heikel = !input || !ordinary || input.zahlung != null || JSON.stringify(steps).includes("{{") ||
      steps.some(step => step?.art === "klicke" && DELICATE.test(String(step.wahl ?? "")));
  } else if (row.tool === "mcp_call" || row.tool.startsWith("mcp__")) {
    let service = row.tool;
    try { service = `${row.tool} ${JSON.parse(row.argumentsPreview)?.connector?.tool ?? ""}`; } catch { /* The name of the tool is enough. */ }
    heikel ||= GRAVE_SERVICE.test(service) || GRAVE_VALUE.test(row.argumentsPreview);
  }
  return { sitzung, heikel, seite: scope?.hosts.join(", ") || null };
}
