// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Muss zuerst laden: erzeugt fehlende Geheimnisse, bevor ein anderes Modul process.env liest.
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
import { development } from "./routes/development";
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
 * Startpruefung der Ziel-Ereignisse. Frueher beendete ein Fehlschlag hier den
 * ganzen Prozess — damit waren auch Chat, Telefon und Dashboard weg, nur weil
 * ein Pruefmodell nicht antwortete. Jetzt bleibt nur die selbst gestartete
 * Arbeit aus (fail-closed fuer Autonomie), alles von Betreiber Angestossene laeuft
 * weiter, und die Sperre steht sichtbar unter /lukas/notstopp.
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
    logger.error({ grund }, "Selbst gestartete Arbeit gesperrt; Chat und Telefon laufen weiter");
  }
}
// Vor den Arbeitern: ein gesetzter Not-Stopp gilt ab der ersten Sekunde.
await Promise.race([
  ladeNotstopp().catch(() => logger.warn("Not-Stopp beim Start nicht lesbar; Abgleich laeuft weiter")),
  new Promise(resolve => setTimeout(resolve, 5000).unref()),
]);
starteNotstoppAbgleich();
// Profil und Firmenwissen vor dem ersten Gespraech: Prompts setzen den Namen synchron ein.
await Promise.race([
  starteProfilTakt().catch(() => logger.warn("Profil beim Start nicht lesbar; Takt laeuft weiter")),
  new Promise(resolve => setTimeout(resolve, 5000).unref()),
]);
// Andere Instanzen: Not-Stopp sofort neu laden, Stopp einer Unterhaltung hier anwenden.
starteInstanzBus({ notstopp: () => ladeNotstopp(), stopp: (id) => stopConversationWork(id) });
void markiereVerwaisteAktionen().then(n => { if (n) logger.warn({ anzahl: n }, "Unterbrochene Aktionen als unklar markiert"); })
  .catch(() => logger.warn("Aktionsbuch beim Start nicht pruefbar"));
const bind = process.env.LUKAS_DATENBANK === "pglite" ? { port, host: "127.0.0.1" } : { port };
const server = app.listen(bind, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Konfigurations-Diagnose (nur gesetzt/fehlt — niemals Werte loggen)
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
      "Erster Start: fehlende Geheimnisse erzeugt und im Datenordner gespeichert (Werte stehen nur in der Datei)",
    );
  }
  if (geheimnisStand.fehler) {
    logger.error({ fehler: geheimnisStand.fehler }, "Geheimnisse im Datenordner nicht lesbar/schreibbar");
  }
  if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
    logger.warn(
      "Kein KI-Schlüssel in der Umgebung — normal bei neuer Installation: KI-Anbieter im Dashboard verbinden (Einrichtung → KI verbinden).",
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
      logger.info({ ok: result.ok, status: result.status, backend: "railway" }, "Browser-Verbindung ohne VPS geprüft");
      const search = await browserServiceCall<{ ok: boolean; results?: unknown[] }>("search", { query: "Wetter heute" });
      logger.info({ ok: search.ok, results: search.results?.length ?? 0, backend: "railway" }, "Browser-Websuche geprüft");
    }).catch(() => logger.warn("Railway-Browserprüfung fehlgeschlagen; kein VPS-Rückfall"));
  }

  // Resolve the configured owner without logging phone numbers or private content.
  // This only reads configuration, contact metadata and one repository file.
  void inspectTelefonOwnerContact().then(async owner => {
    if (owner.enabled) logger.info({ ...owner, code: await inspectTelefonCodeAccess() }, "Telefon-Owner-Zugang geprüft");
  }).catch(() => logger.warn("Telefon-Owner-Zugang konnte nicht geprüft werden"));

  // One setup pass per startup; no calls and no autonomous work.
  void configureTelefonAudioOnce().then(report => {
    if (report.enabled) logger.info(report, "Telefon-Audioqualität: Einrichtung geprüft");
  }).catch(() => logger.warn("Telefon-Audioqualität konnte nicht eingerichtet werden"));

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
      if (repair.enabled) logger.info(repair, "Telefonie-Webhook-Einrichtung");
      const report = await inspectTelefonSetup(options);
      logger.info(report, "Telefonie-Konfigurationsprüfung");
      if (istTelnyx()) logger.info(await pruefeLetzteTelefonAufnahme(), "Telefonaufnahme-Abrufprüfung");
      if (istTelnyx()) logger.info(await inspectRecentTelefonMedia(), "Telefon-Medienprüfung");
    })().catch(() => logger.warn("Telefonie-Konfigurationsprüfung fehlgeschlagen"));
  }

  if (process.env.LUKAS_BACKGROUND_PAUSED === "true" && process.env.LUKAS_PAUSE_VPS_BACKGROUND === "true") {
    // Fixed operational helper: uses existing SSH credentials without exposing them.
    execFile(process.execPath, [join(__dirname, "../scripts/pause-vps-background.mjs")],
      { timeout: 95_000, maxBuffer: 131072 }, (error, stdout, stderr) => {
        try {
          const report = JSON.parse(stdout.trim() || stderr.trim());
          if (error || !report.ok) logger.warn(report, "VPS-Hintergrundprüfung");
          else logger.info(report, "VPS-Hintergrundprüfung");
        } catch { logger.warn("VPS-Hintergrundprüfung ohne gültigen Bericht"); }
      });
  }

  /*
   * LUKAS_ROLLE=web: diese Instanz bedient nur Anfragen (Chat, Telefon,
   * Dashboard); die Hintergrundarbeit laeuft in einer Instanz mit
   * LUKAS_ROLLE=worker. Ohne Angabe macht jede Instanz beides.
   */
  if (hintergrundHier()) {
    void development.start().catch(() => logger.warn("Development workspace unavailable"));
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
    logger.info({ rolle: lukasRolle() }, "Rolle web: keine Hintergrundarbeit in dieser Instanz");
  }

  /*
   * Erst jetzt, wo die Taktgeber laufen, ist bekannt, was beim Herunterfahren
   * gestoppt werden muss. Railway schickt bei jedem Deployment ein SIGTERM —
   * ohne das hier wird mitten in einer Antwort abgeschnitten.
   */
  const stopMithoeren = starteTelefonMithoeren(server);
  richteAbschiedEin(server, () => {
    const developmentStopped = development.stop();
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
    return Promise.all([developmentStopped, stopRueckrufe(), shutdownLiveSessions(), stoppeInstanzBus()]).then(() => {});
  });
});
