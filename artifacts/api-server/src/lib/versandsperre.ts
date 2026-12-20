// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The same action with external effect does not perform twice. THE DEFINITION, against which it
 * stands: the mail goes out, then the connection breaks off, the tool call looks like a failure, the
 * agent tries again. The receiver gets it double — and nothing can be brought back. THE MECHANISM is
 * the unique index, not a query. The attempt to insert is the reservation: two simultaneous moves
 * can not both win, one gets the conflict error. A "look first, then write" would have lost exactly
 * this race — and simultaneous calls are the normal case for an agent, not the special case. Too
 * short and the protection does not work; too long and the same mail cannot be sent twice on the
 * same day, although it may be desired; ten minutes cover every attempt a train makes to repeat it;
 * AND THE FLOW ALSO REALLY MUST BE WASHINGTON. This is where one error was, and a silent one: the
 * unique index goes over (art, fingerprint) — WITHOUT time. The reading path paid attention to the
 * window, but the writing path could never insert again afterwards: the index forbade it, the
 * conflict branch grabbed, and the result was "already done" with ZERO result. The same mail, twenty
 * minutes later, never went out, and Lukas was reported to be already on the way. The way out is not
 * to put time in the index — then there are window edges where two attempts fall into different
 * sides a second apart and the protection does not work. The way out is to TAKE the expired entry in
 * the event of conflict, and do so with a conditional UPDATE, the UPDATE being the race-maker, just
 * like the INSERT before: only one gets the line back. And there's the same protection already in
 * the news table, because every line is created before it's sent, and then the rebuild on it would
 * have touched a tested path without gaining anything.
 */
import { createHash } from "node:crypto";
import { db } from "@workspace/db";
import { versandTable } from "@workspace/db";
import { and, eq, gte, lt } from "drizzle-orm";
import { logger } from "./logger";

const FENSTER_MS = Number(process.env.LUKAS_VERSAND_FENSTER_MS ?? 10 * 60 * 1000);

/*
 * Postgres reports a breach of a unique index as SQLSTATE 23505, which — and only this — identifies
 * the conflict, and looking at the text of the message would depend on the language of the database.
 */
function istEindeutigkeitskonflikt(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "23505";
}

export function fingerabdruck(...teile: unknown[]): string {
  return createHash("sha256").update(teile.map(String).join(" ")).digest("hex").slice(0, 32);
}

export type VersandErgebnis<T> = { wiederholung: boolean; ergebnis: T | string };

/**
 * Do `work` exactly once per fingerprint and time window. When it is repeated, what came out the
 * first time comes back — with `repeat: true' so that the caller can name it. A silent "worked out"
 * would be worse: Lukas would think he had just done something that in truth happened minutes ago.
 */
export async function nurEinmal<T>(
  art: string,
  schluessel: string,
  arbeit: () => Promise<T>,
): Promise<VersandErgebnis<T>> {
  const seit = new Date(Date.now() - FENSTER_MS);

  // Did that happen?
  try {
    const [vorhanden] = await db
      .select()
      .from(versandTable)
      .where(
        and(
          eq(versandTable.art, art),
          eq(versandTable.fingerabdruck, schluessel),
          gte(versandTable.createdAt, seit),
        ),
      )
      .limit(1);

    if (vorhanden) {
      logger.info({ art, schluessel }, "The same action has been going on recently – not repeatedly");
      return { wiederholung: true, ergebnis: vorhanden.ergebnis };
    }
  } catch (err) {
    /*
     * Without a database, it's EXPORTED, not blocked. The balance: a double mail is annoying, a mail
     * that doesn't go out because of a database bug, even though Operator has released it, is worse.
     * The protection is an improvement, not a condition.
     */
    logger.warn({ err, art }, "Shipping block not readable — action runs without it");
    return { wiederholung: false, ergebnis: await arbeit() };
  }

  /*
   * If the process is in the middle of the shipment, the line is still in the middle — and the next
   * attempt doesn't send again.
   */
  try {
    await db
      .insert(versandTable)
      .values({ art, fingerabdruck: schluessel, ergebnis: "", erledigt: false });
  } catch (err) {
    /*
     * ONLY a real conflict of clarity counts here as "another was faster." Before that branch caught
     * EVERY error — a broken connection went through as "already done" and swallowed the mail in
     * silence. This contradicts the rule a few lines above: without database is EXPECTed, not
     * blocked.
     */
    if (!istEindeutigkeitskonflikt(err)) {
      logger.warn({ err, art }, "Shipping block not writable — action runs without it");
      return { wiederholung: false, ergebnis: await arbeit() };
    }

    /*
     * There's one line. Two cases, and they're not the same: fresh — another train is on or was just
     * finished. Don't repeat. expired — the window is over. The line is allowed to be taken over;
     * that's what the window is for. The UPDATE is conditional and atomic: `created_at < since` in
     * the WHERE. Two simultaneous moves can not both get a line back — the second sees an empty
     * result and knows that he has lost.
     */
    const uebernommen = await db
      .update(versandTable)
      .set({ ergebnis: "", erledigt: false, createdAt: new Date() })
      .where(
        and(
          eq(versandTable.art, art),
          eq(versandTable.fingerabdruck, schluessel),
          lt(versandTable.createdAt, seit),
        ),
      )
      .returning({ id: versandTable.id })
      .catch((fehler: unknown) => {
        logger.warn({ err: fehler, art }, "Expired lock not transferable");
        return [] as { id: number }[];
      });

    if (uebernommen.length === 0) {
      logger.info({ art, schluessel }, "A simultaneous call was faster — not repeated");
      /*
       * What came out the first time, if it is already clear. Before it was hard `""` — Lukas got
       * then an empty result reported, even though the mail was demonstrably out.
       */
      const [bestehend] = await db
        .select()
        .from(versandTable)
        .where(and(eq(versandTable.art, art), eq(versandTable.fingerabdruck, schluessel)))
        .limit(1)
        .catch(() => []);
      return { wiederholung: true, ergebnis: bestehend?.ergebnis ?? "" };
    }

    logger.info(
      { art, schluessel },
      "The ban expired – the same action can run again",
    );
  }

  const ergebnis = await arbeit();

  await db
    .update(versandTable)
    .set({ ergebnis: typeof ergebnis === "string" ? ergebnis.slice(0, 2000) : "", erledigt: true })
    .where(and(eq(versandTable.art, art), eq(versandTable.fingerabdruck, schluessel)))
    .catch(() => {});

  return { wiederholung: false, ergebnis };
}
