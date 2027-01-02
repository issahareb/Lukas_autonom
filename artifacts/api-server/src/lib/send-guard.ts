// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db, deliveryTable } from "@workspace/db";
import { and, eq, lt, isNull } from "drizzle-orm";
import { logger } from "./logger";

const windowMs = Number(process.env.LUKAS_VERSAND_FENSTER_MS ?? 600_000);
export type DeliveryResult<T> = { wiederholung: boolean; ergebnis: T | string; uncertain?: boolean };

function isUniquenessConflict(error: unknown): boolean {
  // Drizzle wraps PostgreSQL errors. A network error must never be treated
  // as either a confirmed duplicate or permission to send without a lock.
  const e = error as { code?: string; cause?: { code?: string } } | undefined;
  return (e?.code ?? e?.cause?.code) === "23505";
}

/** Reserve before transport. Only a *completed* reservation may age out.
 * An interrupted/ambiguous delivery requires deliberate operator review.
 */
export async function onlyOnce<T>(
  art: string,
  key: string,
  work: () => Promise<T>,
  actionId?: number,
  previousKey?: string,
): Promise<DeliveryResult<T>> {
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) throw Error("Invalid delivery window");
  const since = new Date(Date.now() - windowMs);
  const match = and(eq(deliveryTable.art, art), eq(deliveryTable.fingerabdruck, key));
  // A read is only an optimization. INSERT or a conditional UPDATE always decides ownership.
  const read = async () => (await db.select().from(deliveryTable).where(match).limit(1))[0];
  const duplicate = (row: Awaited<ReturnType<typeof read>>): DeliveryResult<T> => ({
    wiederholung: true,
    uncertain: !row?.erledigt || !row.ergebnis,
    ergebnis: row?.erledigt ? row.ergebnis : "",
  });
  if (previousKey && previousKey !== key) {
    const [old] = await db.select().from(deliveryTable).where(
      and(eq(deliveryTable.art, art), eq(deliveryTable.fingerabdruck, previousKey)),
    ).limit(1);
    if (old && (!old.erledigt || old.createdAt >= since)) return duplicate(old);
  }
  const existing = await read();
  if (existing && (!existing.erledigt || existing.createdAt >= since)) return duplicate(existing);
  try {
    await db.insert(deliveryTable).values({ art, fingerabdruck: key, ergebnis: "", erledigt: false,actionId:actionId??null });
  } catch (error) {
    if (!isUniquenessConflict(error)) throw error;
    const applied = await db.update(deliveryTable)
      .set({ ergebnis: "", erledigt: false, createdAt: new Date(), actionId:actionId??null,envelopeProof:null })
      .where(and(match, eq(deliveryTable.erledigt, true), lt(deliveryTable.createdAt, since)))
      .returning({ id: deliveryTable.id });
    if (!applied.length) return duplicate(await read());
  }

  let result: T;
  try {
    result = await work();
  } catch (cause) {
    // Includes partial acceptance. Preserve the reservation until checked.
    throw Object.assign(new Error("Delivery outcome unknown. Check the provider before retrying.", { cause }),
      { code: "EDELIVERYUNKNOWN" });
  }
  try {
    const saved = await db.update(deliveryTable)
      .set({ ergebnis: typeof result === "string" ? result.slice(0, 2000) : "", erledigt: true, actionId:actionId ?? null })
      .where(and(match, eq(deliveryTable.erledigt, false), actionId===undefined?isNull(deliveryTable.actionId):eq(deliveryTable.actionId,actionId))).returning({ id: deliveryTable.id });
    if (saved.length !== 1) throw Error("Missing delivery reservation");
  } catch {
    logger.warn({ art }, "Delivery acknowledgement not persisted. Operator review required.");
    return { wiederholung: false, ergebnis: "", uncertain: true };
  }
  return { wiederholung: false, ergebnis: result };
}

export { deliveryKey, deliveryKey as fingerabdruck } from "./delivery-key";
// Preserve the existing module API for consumers.
export type { DeliveryResult as VersandErgebnis };
export { onlyOnce as nurEinmal };
