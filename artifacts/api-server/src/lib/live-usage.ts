// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db, liveVerbrauchTable as liveUsageTable } from "@workspace/db";
import { sql } from "drizzle-orm";

async function saveLiveUsage(input: {
  id: string; model: string; quelle: string; sekunden: number | null;
  gestartetAt: Date; beendet: boolean;
}): Promise<void> {
  const seconds = input.sekunden !== null && Number.isFinite(input.sekunden) && input.sekunden >= 0
    ? input.sekunden : null;
  await db.insert(liveUsageTable).values({ ...input, sekunden: seconds }).onConflictDoUpdate({
    target: liveUsageTable.id,
    set: {
      sekunden: sql`greatest(${liveUsageTable.sekunden}, ${seconds})`,
      beendet: sql`${liveUsageTable.beendet} OR ${input.beendet}`,
      aktualisiertAt: new Date(),
    },
  });
}

// Preserve the existing module API for consumers.
export { saveLiveUsage as speichereLiveVerbrauch };
