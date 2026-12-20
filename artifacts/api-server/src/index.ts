// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { indexMessages as localizedCopy } from "./locales/de";
// Must load first: creates missing secrets before another module reads process.env.
import { geheimnisStand as secretStand, GEHEIMNIS_DATEI as SECRET_FILE } from "./lib/secrets";
import {requireReviewReceipt} from "./lib/review-receipt";
import {initReviews} from "./lib/autonomy-review";
import { sperreSelbststart as lockAutoStart } from "./lib/emergency-stop-state";
import { ladeNotstopp as loadEmergencyStop, starteNotstoppAbgleich as startEmergencyStopComparison } from "./lib/emergency-stop";
import { starteInstanzBus as startInstanceBus, stoppeInstanzBus as stopInstanceBus, hintergrundHier as backgroundHere, lukasRolle as lukasRole } from "./lib/instance-bus";
import { stopConversationWork } from "./lib/chat-work-state";
import { markiereVerwaisteAktionen as markOrphanedActions } from "./lib/action-ledger";
import { startVerbrauchsArchiv as startUsageArchive, stopVerbrauchsArchiv as stopUsageArchive } from "./lib/usage-archive";
import { startRueckrufe as startCallbacks, stopRueckrufe as stopCallbacks } from "./lib/callbacks";
import { inspectTelefonOwnerContact as inspectPhoneOwnerContact } from "./lib/phone-owner";
import { inspectTelefonCodeAccess as inspectPhoneCodeAccess } from "./lib/phone-code-diagnostics";
import { inspectRecentTelefonMedia as inspectRecentPhoneMedia } from "./lib/phone-media-diagnostics";
import { configureTelefonAudioOnce as configurePhoneAudioOnce } from "./lib/phone-audio-setup";
import { repairTelefonWebhookOnce as repairPhoneWebhookOnce } from "./lib/phone-webhook-repair";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { inspectTelefonSetup as inspectPhoneSetup } from "./lib/phone-diagnostics";
import { pruefeLetzteTelefonAufnahme as checkLastPhoneRecording } from "./lib/phone-recording";
import app from "./app";
import { development } from "./routes/development";
import { starteTelefonMithoeren as startPhoneMonitor } from "./lib/call-monitor";
import { startMoltbookWorker, stopMoltbookWorker } from "./lib/moltbook-worker";
import { startAutonomy, stopAutonomy } from "./lib/autonomy";
import { starteZeitplan as startSchedule, stopZeitplan as stopSchedule } from "./lib/schedule";
import { starteAlarme as startAlerts, stopAlarme as stopAlerts } from "./lib/alarm";
import { starteTagesbericht as startDailyReport, stoppeTagesbericht as stopDailyReport } from "./lib/daily-report";
import { startSelbstheilung as startSelfRepair, stopSelbstheilung as stopSelfRepair } from "./lib/self-repair";
import { startSandboxCleanup, stopSandboxCleanup } from "./lib/code-sandbox";
import { startConsolidationWorker, stopConsolidationWorker } from "./lib/consolidation-worker";
import { starteProfilTakt as startProfileInterval } from "./lib/profile";
import { richteAbschiedEin as setFarewellOne } from "./lib/farewell";
import { logger } from "./lib/logger";
import { shutdownLiveSessions } from "./lib/ai/live-session";
import { istTelnyx as isTelnyx, telnyxStand, telnyxXml } from "./lib/telnyx";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);
const isolatedWorker = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

/*
 * Early on, failure here ended the whole process — so chat, phone and dashboard were gone, just
 * because a test model didn't respond. Now only the self-started work is missing (fail-closed for
 * autonomy), everything initiated by Operator continues, and the lock is visible under
 * /lukas/notstopp.
 */
if(!isolatedWorker && process.env.LUKAS_SUPERVISION==="true" && process.env.LUKAS_GOAL_EVENTS_ONLY==="true"){
  try{
    // Deployments and restarts only read a receipt. A missing table or row
    // must stop autonomous starts without triggering paid model requests.
    await requireReviewReceipt();
    await initReviews();
  } catch(e){
    const reason = localizedCopy.reasonStartTestTargetEventsFailed(`${e instanceof Error ? e.name : "unbekannt"}`);
    lockAutoStart(reason);
    logger.error({ grund: reason }, "Self-started work blocked; chat and phone continue to run");
  }
}
// In front of the workers: a set emergency stop applies from the first second.
await Promise.race([
  loadEmergencyStop().catch(() => logger.warn("Emergency stop not readable at start; adjustment continues")),
  new Promise(resolve => setTimeout(resolve, 5000).unref()),
]);
startEmergencyStopComparison();
// Profile and company knowledge before the first conversation: prompts use the name synchronously.
if (!isolatedWorker) await Promise.race([
  startProfileInterval().catch(() => logger.warn("Profile not readable at start; clock continues")),
  new Promise(resolve => setTimeout(resolve, 5000).unref()),
]);
// Other instances: Reload emergency stop immediately, apply stop a conversation here.
startInstanceBus({ notstopp: () => loadEmergencyStop(), stopp: (id) => stopConversationWork(id) });
let sweepingActions = false;
async function recoverActions() {
  if (sweepingActions) return;
  sweepingActions = true;
  try {
    const count = await markOrphanedActions();
    if (count) logger.warn({ count }, "Interrupted actions marked as unclear");
  } catch {
    logger.warn("Action ledger could not be checked");
  } finally { sweepingActions = false; }
}
void recoverActions();
const actionRecovery = setInterval(recoverActions, 5 * 60_000).unref();
const bind = isolatedWorker || process.env.LUKAS_DATENBANK === "pglite" ? { port, host: "127.0.0.1" } : { port };
const server = app.listen(bind, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Configuration diagnosis (only set/missing — never log values)
  const envStatus = Object.fromEntries(
    [
      "DATABASE_URL",
      "AI_INTEGRATIONS_OPENAI_API_KEY",
      "LUKAS_API_TOKEN",
      "ELEVENLABS_API_KEY",
      "ELEVENLABS_LLM_TOKEN",
      "ELEVENLABS_AGENT_ID",
      "MOLTBOOK_API_KEY",
      "VOYAGE_API_KEY",
      "VPS_DATABASE_URL",
    ].map((k) => [k, process.env[k] ? "gesetzt" : "FEHLT"]),
  );
  logger.info(envStatus, "Env-Status");
  if (secretStand.erzeugt.length) {
    logger.warn(
      { erzeugt: secretStand.erzeugt, datei: `${secretStand.verzeichnis}/${SECRET_FILE}` },
      "First start: missing secrets are created and stored in the data folder (values are only in the file)",
    );
  }
  if (secretStand.fehler) {
    logger.error({ fehler: secretStand.fehler }, "Secrets in the data folder not readable/writable");
  }
  if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
    logger.warn(
      "No AI key in the environment — normal for new installation: Connect AI providers in the dashboard (setup → connect AI).",
    );
  }
  if (!process.env.LUKAS_API_TOKEN) {
    logger.warn(process.env.NODE_ENV === "development"
      ? localizedCopy.serverLukasApiTokenMissingDevelopment
      : localizedCopy.serverLukasApiTokenMissingPrivate);
  }

  if (!isolatedWorker && process.env.LUKAS_BROWSER_URL && process.env.LUKAS_BROWSER_STARTUP_CHECK === "true") {
    void import("./lib/browser-service").then(async ({ browserServiceCall }) => {
      const result = await browserServiceCall<{ ok: boolean; status?: number }>("render", { url: "https://example.com", scrolls: 0 });
      logger.info({ ok: result.ok, status: result.status, backend: "railway" }, "Browser connection without VPS checked");
      const search = await browserServiceCall<{ ok: boolean; results?: unknown[] }>("search", { query: localizedCopy.querySearchWeatherToday });
      logger.info({ ok: search.ok, results: search.results?.length ?? 0, backend: "railway" }, "Browser web search checked");
    }).catch(() => logger.warn("Railway browser check failed; no VPS relapse"));
  }

  // Resolve the configured owner without logging phone numbers or private content.
  // This only reads configuration, contact metadata and one repository file.
  if (!isolatedWorker) void inspectPhoneOwnerContact().then(async owner => {
    if (owner.enabled) logger.info({ ...owner, code: await inspectPhoneCodeAccess() }, "Telephone owner access checked");
  }).catch(() => logger.warn("Phone owner access could not be checked"));

  // One setup pass per startup; no calls and no autonomous work.
  if (!isolatedWorker) void configurePhoneAudioOnce().then(report => {
    if (report.enabled) logger.info(report, "Telephone Audio Quality: Setup tested");
  }).catch(() => logger.warn("Phone audio quality could not be set up"));

  // One read-only provider check per startup; never log keys or the signed XML.
  if (!isolatedWorker && isTelnyx()) {
    void Promise.resolve().then(() => {
      telnyxXml("", "eingehend"); // Validate the configured OpenAI SIP destination.
      return telnyxStand();
    }).then(stand => logger.info(stand, "Telnyx-Status"))
      .catch(err => logger.warn({ grund: err instanceof Error ? err.message : localizedCopy.grundServerConfigurationIncomplete }, "Telnyx-Status"));
  }

  if (!isolatedWorker && (process.env.LUKAS_TELEFON_DIAGNOSE === "true" || process.env.LUKAS_TELEFON_WEBHOOK_REPAIR === "true")) {
    void (async () => {
      const options = { publicBaseUrl: process.env.LUKAS_PUBLIC_URL };
      const repair = await repairPhoneWebhookOnce(options);
      if (repair.enabled) logger.info(repair, "Telephony webhook facility");
      const report = await inspectPhoneSetup(options);
      logger.info(report, "Telephony configuration check");
      if (isTelnyx()) logger.info(await checkLastPhoneRecording(), "Telephone recording check");
      if (isTelnyx()) logger.info(await inspectRecentPhoneMedia(), "Telephone media checking services");
    })().catch(() => logger.warn("Telephony configuration check failed"));
  }

  if (!isolatedWorker && process.env.LUKAS_BACKGROUND_PAUSED === "true" && process.env.LUKAS_PAUSE_VPS_BACKGROUND === "true") {
    // Fixed operational helper: uses existing SSH credentials without exposing them.
    execFile(process.execPath, [join(__dirname, "../scripts/pause-vps-background.mjs")],
      { timeout: 95_000, maxBuffer: 131072 }, (error, stdout, stderr) => {
        try {
          const report = JSON.parse(stdout.trim() || stderr.trim());
          if (error || !report.ok) logger.warn(report, "VPS background check");
          else logger.info(report, "VPS background check");
        } catch { logger.warn("VPS background check without valid report"); }
      });
  }

  /*
   * LUKAS_ROLLE=web: this instance only serves requests (chat, telephone, dashboard); the background
   * work runs in an instance with LUKAS-ROLLE = worker.
   */
  if (!isolatedWorker && backgroundHere()) {
    void development.start().catch(() => logger.warn("Development workspace unavailable"));
    startUsageArchive();
    startCallbacks();
    startMoltbookWorker();
    startAutonomy();
    startSelfRepair();
    startConsolidationWorker();
    startSandboxCleanup();
    startSchedule();
    startAlerts();
    startDailyReport();
  } else {
    logger.info({ rolle: lukasRole() }, "Role web: no background work in this instance");
  }

  /*
   * Only now that the clocks are running is it known what to stop at the shutdown. Railway sends a
   * SIGTERM every deployment — without this, it cuts off in the middle of a response.
   */
  const stopMonitor = isolatedWorker ? () => {} : startPhoneMonitor(server);
  setFarewellOne(server, () => {
    const developmentStopped = development.stop();
    clearInterval(actionRecovery);
    stopUsageArchive();
    stopMonitor();
    stopAutonomy();
    stopMoltbookWorker();
    stopSelfRepair();
    stopConsolidationWorker();
    stopSandboxCleanup();
    stopSchedule();
    stopAlerts();
    stopDailyReport();
    return Promise.all([developmentStopped, stopCallbacks(), shutdownLiveSessions(), stopInstanceBus()]).then(() => {});
  });
});
