// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Must load first: creates missing secrets before another module reads process.env.
import { geheimnisStand, GEHEIMNIS_DATEI } from "./lib/geheimnisse";
import {requireReviewReceipt} from "./lib/review-receipt";
import {initReviews} from "./lib/autonomy-review";
import { sperreSelbststart } from "./lib/notstopp-zustand";
import { ladeNotstopp, starteNotstoppAbgleich } from "./lib/notstopp";
import { starteInstanzBus, stoppeInstanzBus, hintergrundHier, lukasRolle } from "./lib/instanz-bus";
import { stopConversationWork } from "./lib/chat-work-state";
import { markiereVerwaisteAktionen } from "./lib/aktionsbuch";
import { startVerbrauchsArchiv, stopVerbrauchsArchiv } from "./lib/verbrauch-archiv";
import { startRueckrufe, stopRueckrufe } from "./lib/rueckrufe";
import { inspectTelefonOwnerContact } from "./lib/telefon-owner";
import { inspectTelefonCodeAccess } from "./lib/telefon-code-diagnose";
import { inspectRecentTelefonMedia } from "./lib/telefon-medien-diagnose";
import { configureTelefonAudioOnce } from "./lib/telefon-audio-setup";
import { repairTelefonWebhookOnce } from "./lib/telefon-webhook-repair";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { inspectTelefonSetup } from "./lib/telefon-diagnose";
import { pruefeLetzteTelefonAufnahme } from "./lib/telefon-aufnahme";
import app from "./app";
import { starteTelefonMithoeren } from "./lib/telefon-mithoeren";
import { startMoltbookWorker, stopMoltbookWorker } from "./lib/moltbook-worker";
import { startAutonomy, stopAutonomy } from "./lib/autonomy";
import { starteZeitplan, stopZeitplan } from "./lib/zeitplan";
import { starteAlarme, stopAlarme } from "./lib/alarm";
import { starteTagesbericht, stoppeTagesbericht } from "./lib/tagesbericht";
import { startSelbstheilung, stopSelbstheilung } from "./lib/selbstheilung";
import { startSandboxCleanup, stopSandboxCleanup } from "./lib/code-sandbox";
import { startConsolidationWorker, stopConsolidationWorker } from "./lib/consolidation-worker";
import { starteProfilTakt } from "./lib/profil";
import { richteAbschiedEin } from "./lib/abschied";
import { logger } from "./lib/logger";
import { shutdownLiveSessions } from "./lib/ai/live-session";
import { istTelnyx, telnyxStand, telnyxXml } from "./lib/telnyx";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

/*
 * Early on, failure here ended the whole process — so chat, phone and dashboard were gone, just
 * because a test model didn't respond. Now only the self-started work is missing (fail-closed for
 * autonomy), everything initiated by Operator continues, and the lock is visible under
 * /lukas/notstopp.
 */
if(process.env.LUKAS_SUPERVISION==="true" && process.env.LUKAS_GOAL_EVENTS_ONLY==="true"){
  try{
    // Deployments and restarts only read a receipt. A missing table or row
    // must stop autonomous starts without triggering paid model requests.
    await requireReviewReceipt();
    await initReviews();
  } catch(e){
    const grund = `Startpruefung der Ziel-Ereignisse fehlgeschlagen (${e instanceof Error ? e.name : "unbekannt"})`;
    sperreSelbststart(grund);
    logger.error({ grund }, "Self-started work blocked; chat and phone continue to run");
  }
}
// In front of the workers: a set emergency stop applies from the first second.
await Promise.race([
  ladeNotstopp().catch(() => logger.warn("Emergency stop not readable at start; adjustment continues")),
  new Promise(resolve => setTimeout(resolve, 5000).unref()),
]);
starteNotstoppAbgleich();
// Profile and company knowledge before the first conversation: prompts use the name synchronously.
await Promise.race([
  starteProfilTakt().catch(() => logger.warn("Profile not readable at start; clock continues")),
  new Promise(resolve => setTimeout(resolve, 5000).unref()),
]);
// Other instances: Reload emergency stop immediately, apply stop a conversation here.
starteInstanzBus({ notstopp: () => ladeNotstopp(), stopp: (id) => stopConversationWork(id) });
void markiereVerwaisteAktionen().then(n => { if (n) logger.warn({ anzahl: n }, "Interrupted actions marked as unclear"); })
  .catch(() => logger.warn("Action book not auditable at start"));
const bind = process.env.LUKAS_DATENBANK === "pglite" ? { port, host: "127.0.0.1" } : { port };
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
  if (geheimnisStand.erzeugt.length) {
    logger.warn(
      { erzeugt: geheimnisStand.erzeugt, datei: `${geheimnisStand.verzeichnis}/${GEHEIMNIS_DATEI}` },
      "First start: missing secrets are created and stored in the data folder (values are only in the file)",
    );
  }
  if (geheimnisStand.fehler) {
    logger.error({ fehler: geheimnisStand.fehler }, "Secrets in the data folder not readable/writable");
  }
  if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
    logger.warn(
      "No AI key in the environment — normal for new installation: Connect AI providers in the dashboard (setup → connect AI).",
    );
  }
  if (!process.env.LUKAS_API_TOKEN) {
    logger.warn(process.env.NODE_ENV === "development"
      ? "LUKAS_API_TOKEN fehlt — Entwicklungsmodus: die private API ist offen."
      : "LUKAS_API_TOKEN fehlt — die private API bleibt GESCHLOSSEN (503), bis der Token gesetzt ist.");
  }

  if (process.env.LUKAS_BROWSER_URL && process.env.LUKAS_BROWSER_STARTUP_CHECK === "true") {
    void import("./lib/browser-service").then(async ({ browserServiceCall }) => {
      const result = await browserServiceCall<{ ok: boolean; status?: number }>("render", { url: "https://example.com", scrolls: 0 });
      logger.info({ ok: result.ok, status: result.status, backend: "railway" }, "Browser connection without VPS checked");
      const search = await browserServiceCall<{ ok: boolean; results?: unknown[] }>("search", { query: "Wetter heute" });
      logger.info({ ok: search.ok, results: search.results?.length ?? 0, backend: "railway" }, "Browser web search checked");
    }).catch(() => logger.warn("Railway browser check failed; no VPS relapse"));
  }

  // Resolve the configured owner without logging phone numbers or private content.
  // This only reads configuration, contact metadata and one repository file.
  void inspectTelefonOwnerContact().then(async owner => {
    if (owner.enabled) logger.info({ ...owner, code: await inspectTelefonCodeAccess() }, "Telephone owner access checked");
  }).catch(() => logger.warn("Phone owner access could not be checked"));

  // One setup pass per startup; no calls and no autonomous work.
  void configureTelefonAudioOnce().then(report => {
    if (report.enabled) logger.info(report, "Telephone Audio Quality: Setup tested");
  }).catch(() => logger.warn("Phone audio quality could not be set up"));

  // One read-only provider check per startup; never log keys or the signed XML.
  if (istTelnyx()) {
    void Promise.resolve().then(() => {
      telnyxXml("", "eingehend"); // Validate the configured OpenAI SIP destination.
      return telnyxStand();
    }).then(stand => logger.info(stand, "Telnyx-Status"))
      .catch(err => logger.warn({ grund: err instanceof Error ? err.message : "Konfiguration unvollständig" }, "Telnyx-Status"));
  }

  if (process.env.LUKAS_TELEFON_DIAGNOSE === "true" || process.env.LUKAS_TELEFON_WEBHOOK_REPAIR === "true") {
    void (async () => {
      const options = { publicBaseUrl: process.env.LUKAS_PUBLIC_URL };
      const repair = await repairTelefonWebhookOnce(options);
      if (repair.enabled) logger.info(repair, "Telephony webhook facility");
      const report = await inspectTelefonSetup(options);
      logger.info(report, "Telephony configuration check");
      if (istTelnyx()) logger.info(await pruefeLetzteTelefonAufnahme(), "Telephone recording check");
      if (istTelnyx()) logger.info(await inspectRecentTelefonMedia(), "Telephone media checking services");
    })().catch(() => logger.warn("Telephony configuration check failed"));
  }

  if (process.env.LUKAS_BACKGROUND_PAUSED === "true" && process.env.LUKAS_PAUSE_VPS_BACKGROUND === "true") {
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
  if (hintergrundHier()) {
    startVerbrauchsArchiv();
    startRueckrufe();
    startMoltbookWorker();
    startAutonomy();
    startSelbstheilung();
    startConsolidationWorker();
    startSandboxCleanup();
    starteZeitplan();
    starteAlarme();
    starteTagesbericht();
  } else {
    logger.info({ rolle: lukasRolle() }, "Role web: no background work in this instance");
  }

  /*
   * Only now that the clocks are running is it known what to stop at the shutdown. Railway sends a
   * SIGTERM every deployment — without this, it cuts off in the middle of a response.
   */
  const stopMithoeren = starteTelefonMithoeren(server);
  richteAbschiedEin(server, () => {
    stopVerbrauchsArchiv();
    stopMithoeren();
    stopAutonomy();
    stopMoltbookWorker();
    stopSelbstheilung();
    stopConsolidationWorker();
    stopSandboxCleanup();
    stopZeitplan();
    stopAlarme();
    stoppeTagesbericht();
    return Promise.all([stopRueckrufe(), shutdownLiveSessions(), stoppeInstanzBus()]).then(() => {});
  });
});
