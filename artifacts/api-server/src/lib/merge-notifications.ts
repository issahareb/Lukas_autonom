// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMergeNotificationsMessages as localizedCopy } from "../locales/de";
import { db, meldungen as notifications } from "@workspace/db";
import { and, asc, eq, inArray } from "drizzle-orm";
import { ordinaryNotice } from "./notification-policy";

/** Explicit owner choice. Keep both records and all text; never turn a
 * guessed semantic similarity into a resolved problem or an owner answer. */
async function executeNotificationsTogether(id: number, goalId: number): Promise<void> {
  await db.transaction(async tx => {
    const rows = await tx.select().from(notifications).where(and(inArray(notifications.id, [id, goalId]), ordinaryNotice()))
      .orderBy(asc(notifications.id)).for("update");
    const source = rows.find(m => m.id === id), target = rows.find(m => m.id === goalId);
    if (!source || !target || source.id === target.id || source.status !== "offen" || target.status !== "offen") {
      throw new Error(localizedCopy.executeNotificationsTogetherSelectTwoDifferentOpenMessages);
    }
    const text = localizedCopy.executeNotificationsTogetherMergedMessage(`${target.text}`, `${source.id}`, `${source.betreff}`, `${source.createdAt.toISOString()}`, `${source.text}`);
    if (text.length > 40000) throw new Error(localizedCopy.executeNotificationsTogetherMergedMessageWouldTooLong);
    await tx.update(notifications).set({ text, dringend: target.dringend || source.dringend }).where(eq(notifications.id, goalId));
    await tx.update(notifications).set({ status: "erledigt", erledigtAt: new Date(), gelesen: true,
      antwort: localizedCopy.antwortWhereMergedIntoMessageRequestRemains(`${goalId}`) }).where(eq(notifications.id, id));
  });
}

// Preserve the existing module API for consumers.
export { executeNotificationsTogether as fuehreMeldungenZusammen };
