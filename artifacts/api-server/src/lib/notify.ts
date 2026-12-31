// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libNotifyMessages as localizedCopy } from "../locales/de";
import { db } from "@workspace/db";
import { notifications, type Notice } from "@workspace/db";
import { and, asc, desc, eq } from "drizzle-orm";
import { NoticeUnavailable, ordinaryNotice } from "./notification-policy";
import { logger } from "./logger";
import { normalizeSubject, noticeIsStale } from "./notification-status";
import { isQuietReport } from "./report-facts";

/*
 * What Lukas needs from Operator. In autonomous running, he works alone. If he needs something that
 * only Operator can give — a decision, an access, an answer — he has stood still until Operator
 * looked in the wrong way. The first attempt wrote it into the chat and sent it to the phone, both
 * of which were wrong, and the chat contains a message between messages, and you don't see what's
 * left open; WhatsApp is a break that Operator didn't want. So it's a place with a state: a message
 * is OPEN until the operator responds. The dashboard says the number of open ones — so you can see
 * at a glance if Lukas is waiting for something.
 */

/*
 * Not twice the same. The autonomous run starts again and again. Without a lock, the same open
 * question ends up in the tab every time it passes — and a tab where the same question is repeated
 * is no longer read. How fast this is rampant is hanging on the clock (LUKAS_AUTONOMY_INTERVAL_MIN);
 * that it is ramping, not. The lock is hanged here NOT on the memory, but on the open message
 * itself: as long as one is open with the same subject, no second one is added. This also survives a
 * new start, and it is the more honest rule – it is about the fact that the question is still
 * unanswered.
 */
async function alreadyPending(subject: string): Promise<Notice | undefined> {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.status, "offen"));
  return rows.find(m => normalizeSubject(m.betreff) === normalizeSubject(subject));
}

export async function notifyOperator(opts: {
  betreff: string;
  text: string;
  dringend?: boolean;
}): Promise<string> {
  const subject = opts.betreff.trim();
  const text = opts.text.trim();
  if (!subject || !text) {
    throw new Error(localizedCopy.reportYouDuringWithoutSubjectTextBetreiberDoes);
  }

  const pending = await alreadyPending(subject);
  if (pending) {
    return (
      localizedCopy.reportYouDuringAlreadyOpenBetreiberSince(`${subject}`) +
      localizedCopy.reportYouDuringSoHeHasWaitHis(`${pending.createdAt.toLocaleString("de-DE")}`) +
      localizedCopy.reportYouDuringMeantimeMGoingWorkSomething +
      localizedCopy.reportYouDuringNothingGetsHisNerves
    );
  }

  const [row] = await db
    .insert(notifications)
    .values({ betreff: subject, text, dringend: opts.dringend === true })
    .returning();

  logger.info({ id: row.id, urgent: row.dringend }, "Operator notified");

  return (
    localizedCopy.reportYouDuringMessageNowDashboardUnderMessages(`${subject}`) +
    localizedCopy.reportYouDuringDonTStopKeepWorking +
    localizedCopy.reportYouDuringNextRun
  );
}

/*
 * A request from the website. DO NOT know about Operator(): the feature has a repetition lock at the
 * top because Lukas asks the same question 48 times a day in 30-minute intervals. Two people can
 * solve "New request - Max" on the same day, and the second one would have quietly disappeared. A
 * lost prospect is more expensive than a double entry, so it is inserted here without a lock.
 * urgent: true is not a drama, but the truth about the object - someone is waiting for answer, and
 * the message list sorts urgent visible up.
 */
export async function notifyWebsiteEnquiry(opts: {
  name: string;
  email: string;
  projektart: string;
  firma?: string;
  nachricht: string;
  quelle?: string;
}): Promise<Notice> {
  const name = opts.name.trim();
  const email = opts.email.trim();
  if (!name || !email) {
    throw new Error(localizedCopy.enquiryFromWebsiteWithoutNameEmailRequestCannot);
  }

  /*
   * The subject is what Operator sees in the list before it opens anything, so get to what it's
   * about and who — not the word request alone.
   */
  const subject = localizedCopy.subjectEnquiryFromRequest(`${opts.projektart.trim()}`, `${name}`);

  const lines = [
    `Name:        ${name}`,
    `E-Mail:      ${email}`,
    opts.firma?.trim() ? `Firma:       ${opts.firma.trim()}` : null,
    `Projektart:  ${opts.projektart.trim()}`,
    `Eingegangen: ${new Date().toLocaleString("de-DE")}`,
    opts.quelle?.trim() ? `Quelle:      ${opts.quelle.trim()}` : null,
    "",
    opts.nachricht.trim() || localizedCopy.filterLinesNotLeaveMessage,
    "",
    /*
     * The answer in this tab goes to Lukas, not to the customer, and without this sentence, that
     * would be an obvious and expensive confusion.
     */
    localizedCopy.filterLinesResponses(`${email}`),
  ].filter(Boolean);

  const [row] = await db
    .insert(notifications)
    .values({ betreff: subject, text: lines.join("\n"), dringend: true })
    .returning();

  logger.info({ id: row.id }, "Request received from the website");
  return row;
}

/*
 * What's waiting for Operator right now — for the start page. Know the REPORTS SELF, not just their
 * number. A number says "something's up" and moves work to a second click; that's how counters are
 * created that are up to 3 for weeks. If you read the subject, you decide in the same second whether
 * it's now. recent confirmed messages, long ago unchecked ones. Within these groups: urgent first,
 * then the oldest.
 */
export async function pendingNotifications(limit = 5): Promise<Notice[]> {
  return (await pendingNoticePage(limit)).items;
}

/** Slice and count the same read even if another tab resolves a notice mid-request. */
export async function pendingNoticePage(limit = 5, now = Date.now()) {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.status, "offen"))
    .orderBy(desc(notifications.dringend), asc(notifications.createdAt));
  // Nothing waits in a quiet daily report. It lies in the inbox, but does not call.
  const waiting = rows.filter(row => !isQuietReport(row));
  const items = waiting.sort((a, b) => Number(noticeIsStale(a, now)) - Number(noticeIsStale(b, now)) ||
    Number(b.dringend) - Number(a.dringend) || a.createdAt.getTime() - b.createdAt.getTime()).slice(0, limit);
  return { items, total: waiting.length };
}

export async function confirmNotice(id: number): Promise<Notice> {
  const [row] = await db.update(notifications).set({ geprueftAt: new Date() })
    .where(and(eq(notifications.id, id), eq(notifications.status, "offen"), ordinaryNotice())).returning();
  if (!row) throw new Error(localizedCopy.confirmNoticeOpenMessageNotFound);
  return row;
}

export async function listNotifications(): Promise<Notice[]> {
  return db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(200);
}

export async function pendingCount(): Promise<number> {
  const rows = await db.select().from(notifications).where(eq(notifications.status, "offen"));
  return rows.length;
}

/** Operator responds. So the message is done — the response goes to Lukas. */
export async function answerNotice(id: number, answer: string): Promise<Notice> {
  const [row] = await db
    .update(notifications)
    .set({
      status: "erledigt",
      antwort: answer.trim() || null,
      // An unanswered system notice cannot be queued as operator feedback.
      gelesen: false,
      erledigtAt: new Date(),
    })
    .where(and(eq(notifications.id, id), eq(notifications.status, "offen"), ordinaryNotice()))
    .returning();
  if (!row) throw new NoticeUnavailable(localizedCopy.answerNoticeMessageDoesNotExist(`${id}`));
  logger.info({ id }, "Message answered");
  return row;
}

/*
 * Answers that Lukas doesn't know yet — and then mark them as seen. Without that, the tab would be a
 * dead end: Lukas asks, operator answers, and the answer never arrives. That's the difference
 * between a mailbox and a complaint box.
 */
export async function newReplies(): Promise<string> {
  const rows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.status, "erledigt"), eq(notifications.gelesen, false), ordinaryNotice()))
    .orderBy(desc(notifications.erledigtAt))
    .limit(10);

  if (rows.length === 0) return "";

  for (const r of rows) {
    await db.update(notifications).set({ gelesen: true }).where(eq(notifications.id, r.id));
  }

  return (
    localizedCopy.newAnswersBetreiberGrossHasAnsweredNotifications +
    rows
      .map(
        (r) =>
          localizedCopy.joinNewAnswersQuestion(`${r.betreff}`, `${r.text.slice(0, 300)}`) +
          localizedCopy.joinNewAnswersHisAnswer(`${r.antwort?.trim() || localizedCopy.acknowledgedWithoutText}`),
      )
      .join("\n") +
    localizedCopy.newAnswersThatSWhyWaitedTake
  );
}

// Preserve the existing module API for consumers.
export { notifyOperator as meldeDichBeimBetreiber };
export { notifyWebsiteEnquiry as anfrageVonWebsite };
export { pendingNotifications as offeneMeldungen };
export { confirmNotice as bestaetigeMeldung };
export { listNotifications as listeMeldungen };
export { pendingCount as offeneAnzahl };
export { answerNotice as beantworteMeldung };
export { newReplies as neueAntworten };
