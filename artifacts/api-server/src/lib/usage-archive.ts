// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libUsageArchiveMessages as localizedCopy } from "../locales/de";
import { db, verbrauchBerichte as usageReports } from '@workspace/db';
import { eq } from 'drizzle-orm';
import { fallstudienBericht as caseStudiesReport } from './usage-case-study';
import { logger } from './logger';
import { archivLogDaten as archiveLogData } from './usage-log';
let timer: ReturnType<typeof setTimeout> | undefined;
let stopped = true;
// Keep summary and values in one line even when production uses pino-pretty.
// A filtered Railway log read must return the data, not only a message heading.
function archiveLogLine(data: Record<string, unknown>): string {
  return "LUKAS_EFFIZIENZ " + JSON.stringify(data);
}
function logReceipt(data: Record<string, unknown>) { logger.info(archiveLogLine(data)); }

/** No paid API/model calls. A durable daily snapshot plus connector-readable summaries. */
async function archiveUsage() {
  const id = `usage-v2-${new Date().toISOString().slice(0,10)}`;
  let [row] = await db.select().from(usageReports).where(eq(usageReports.id,id)).limit(1);
  if (!row) {
    const report = await caseStudiesReport();
    await db.insert(usageReports).values({id,sha256:report.nachweis.sha256,daten:JSON.parse(JSON.stringify(report))}).onConflictDoNothing();
    [row] = await db.select().from(usageReports).where(eq(usageReports.id,id)).limit(1);
  }
  if (!row) throw new Error(localizedCopy.archiveUsageConsumptionArchiveCouldNotConfirmed);
  const b = row.daten as Awaited<ReturnType<typeof caseStudiesReport>>;
  const basis = {berichtId:row.id,sha256:row.sha256,stand:b.stand,version:2};
  for (const data of archiveLogData(basis,b)) logReceipt(data);
  return row;
}
function startUsageArchive() {
  if (!stopped) return;
  stopped = false;
  const run = async () => {
    try { await archiveUsage(); }
    catch(err) { logger.warn({err},'LUKAS_EFFIZIENZ_FEHLER'); }
    finally {
      // Retry failures hourly; the successful daily snapshot is immutable and reused on restart.
      if(!stopped){timer=setTimeout(run,60*60*1000);timer.unref();}
    }
  };
  timer=setTimeout(run,30_000);timer.unref();
}
function stopUsageArchive(){stopped=true;if(timer)clearTimeout(timer);timer=undefined;}

// Preserve the existing module API for consumers.
export { archiveLogLine as archivLogZeile };
export { archiveUsage as archiviereVerbrauch };
export { startUsageArchive as startVerbrauchsArchiv };
export { stopUsageArchive as stopVerbrauchsArchiv };
