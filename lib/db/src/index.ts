// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

/*
 * The pool with express limits instead of the defaults. Previously, it was just the connection
 * string, and so it was: ten connections, no time limit when establishing a connection, no time
 * limits for idle. Each of these three presets has a catch: - Ten is scarce, since the background
 * laefes each hold their own connection for their lock. Twenty is still far below what Postgres
 * allows, but leaves breath. - WITHOUT TIMELIMIT when establishing a connection, a request to a dead
 * database waits for unlimited time. The browser sees a page that loads and loads; an error after
 * ten seconds is more honest. - WITHOUT LOANSLAUF-TIMELIMIT, connections remain open at night until
 * the provider cuts them from his side - and then the error comes on a connection that is no longer
 * attributed to a request (see pool.on("error") in farewell.ts).
 */
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Legacy action and delivery timestamps have no zone. The ledger reads
  // these as UTC. Set the same clock before lending out *each* connection,
  // including new clients after a database restart. pg-pool awaits this.
  onConnect: async (client) => { await client.query("SET TIME ZONE 'UTC'"); },
  max: Number(process.env.DATABASE_POOL_MAX ?? 20),
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
});
export const db = drizzle(pool, { schema });

export * from "./schema";

// Export the same bindings at the package boundary. Drizzle still receives
// the original schema exactly once, with its stored keys and column names.
export {
  type Zugang as Access,
  type Aktion as Action,
  aktionenTable as actionsTable,
  type KiZugang as AiCredential,
  kiZugaengeTable as aiCredentialsTable,
  type AutonomieStand as AutonomyState,
  autonomieStandTable as autonomyStateTable,
  rueckrufe as callbacks,
  kanalAntworten as channelReplies,
  type Firmenwissen as CompanyKnowledge,
  firmenwissenTable as companyKnowledgeTable,
  zugaenge as credentials,
  type Tageskosten as DailyCost,
  tageskostenTable as dailyCostsTable,
  tagesberichte as dailyReports,
  type Versand as Delivery,
  versandTable as deliveryTable,
  notstoppTable as emergencyStopTable,
  type Erfahrung as Experience,
  erfahrungenTable as experiencesTable,
  faktenpruefung as factChecks,
  zielArbeitTable as goalWorkTable,
  type InsertMeldung as InsertNotice,
  insertMeldungSchema as insertNoticeSchema,
  type InsertTelefonNummer as InsertPhoneNumber,
  insertTelefonNummerSchema as insertPhoneNumberSchema,
  liveVerbrauchTable as liveUsageTable,
  type Meldung as Notice,
  meldungen as notifications,
  openaiGuthabenTable as openaiBalanceTable,
  type TelefonAnruf as PhoneCall,
  telefonAnrufe as phoneCalls,
  telefonAnfragen as phoneEnquiries,
  telefonGedaechtnis as phoneMemory,
  type TelefonNummer as PhoneNumber,
  telefonNummern as phoneNumbers,
  type Profil as Profile,
  profilTable as profileTable,
  dauerauftraegeTable as recurringJobsTable,
  laufSchritteTable as runStepsTable,
  type SmsNachricht as SmsMessage,
  smsNachrichten as smsMessages,
  verbrauchAufrufe as usageCalls,
  verbrauchAuftraege as usageJobs,
  verbrauchBerichte as usageReports,
  verbrauchAbnahmen as usageReviews,
  arbeitsfortschritt as workProgress,
} from "./schema";
