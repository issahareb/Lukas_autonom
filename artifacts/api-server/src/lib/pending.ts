// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { approvalTraits, type ApprovalTraits } from "./approval-traits";
import { APPROVAL_REVISION } from "./approval-revision";
export { APPROVAL_REVISION };
import { noticeIsStale } from "./notification-status";
/*
 * What's waiting for Operator. THE ONLASS: Lukas reports when he gets stuck alone — and then stops.
 * The message was in a tab of his own, the open permits in a second. You only saw both when you
 * already knew that something was up, and whoever knew that didn't need the view anymore. WHY AS OWN
 * MODULE and not in the route: the one rule that matters is sorting out expired permits. In a route
 * truncated area, it would be a line that no one checks — and it is precisely those lines that
 * disappear later on when remodeling.
 */
import { db } from "@workspace/db";
import { approvals } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { pendingNoticePage } from "./notify";
import { reportFacts, type ReportFacts } from "./report-facts";

export type PendingNotice = {
  id: number;
  betreff: string;
  text: string;
  dringend: boolean;
  createdAt: string;
  veraltet?: boolean;
  geprueftAt?: string | null;
  /** The numbers of a daily report. */
  report: ReportFacts | null;
};

export type PendingApproval = {
  id: number;
  tool: string;
  riskTier: string;
  argumentsPreview: string;
  expiresAt: string;
} & ApprovalTraits;

export type Pending = {
  meldungen: PendingNotice[];
  freigaben: PendingApproval[];
  /** How much there is TOTAL — the lists above are shortened. */
  gesamt: { meldungen: number; freigaben: number; };
};

/** How many are on the front page, more becomes the wall. */
const SHOW = 5;

export async function pending(nowValue = Date.now()): Promise<Pending> {
  const [notifications, rawApprovals] = await Promise.all([
    pendingNoticePage(SHOW, nowValue),
    db
      .select()
      .from(approvals)
      .where(eq(approvals.status, "pending"))
      .orderBy(desc(approvals.createdAt)),
  ]);

  /*
   * Expired ones fly out HERE, not in the surface. "pending" just means that no one has decided —
   * not that one can still decide. If you offer an expired permit, the operator presses "Allow",
   * shows no error, and he thinks that what is still open is done. Lukas waits for something that
   * never comes. And it stands at ONE place: the same rule in server and view is the same rule at
   * two places, and at some point in one of them wrong.
   */
  const pendingValue = rawApprovals.filter((a) => a.policyRevision === APPROVAL_REVISION && a.expiresAt.getTime() > nowValue);

  return {
    meldungen: notifications.items.map((m) => ({
      id: m.id,
      betreff: m.betreff,
      text: m.text,
      dringend: m.dringend,
      createdAt: m.createdAt.toISOString(),
      veraltet: noticeIsStale(m, nowValue),
      geprueftAt: m.geprueftAt?.toISOString() ?? null,
      report: reportFacts(m),
    })),
    freigaben: pendingValue.slice(0, SHOW).map((a) => ({
      id: a.id,
      tool: a.tool,
      riskTier: a.riskTier,
      argumentsPreview: a.argumentsPreview,
      ...approvalTraits(a),
      expiresAt: a.expiresAt.toISOString(),
    })),
    /*
     * The total number separate from the shown five. "and 3 more" is a more honest indication than a
     * list that ends tacitly - otherwise you keep five for everything and permanently overlook the
     * rest.
     */
    gesamt: { meldungen: notifications.total, freigaben: pendingValue.length },
  };
}

// Preserve the existing module API for consumers.
export type { PendingNotice as WartendeMeldung };
export type { PendingApproval as WartendeFreigabe };
export type { Pending as Wartendes };
export { pending as wartendes };
