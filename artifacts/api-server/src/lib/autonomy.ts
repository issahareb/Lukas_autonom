// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { plannedMode, plannedBrief, type GoalBrief } from "./goal-planner";
import { withinPlan } from "@workspace/lukas-core/usage/goal-budget";
import { addReviewStep, routineFor, submitReview, startReviews, processReview } from "./autonomy-review";
import { backgroundPaused, supervised, goalEventsOnly, pauseKonfiguriert as pauseConfigured, goalEventsKonfiguriert as goalEventsConfigured } from "./background-pause";
import { db } from "@workspace/db";
import { goalsTable, diaryTable, approvals } from "@workspace/db";
import { eq, desc, and, gt, inArray } from "drizzle-orm";
import { runLukasTurn } from "./lukas-brain";
import { openEpisode, closeEpisode } from "./memory-writer";
import { logger } from "./logger";
import { neueAntworten as newAnswers } from "./notify";
import { anlass as trigger, laufNotiert as recordRun } from "./autonomy-trigger";
import { mitSperre as withLock } from "./run-lock";
import { budgetTor } from "./daily-budget";
import { kennzahlenHinweis as metricsHint, meldeAuffaelligkeiten as reportAnomalies } from "./metrics";
import { closeInterruptedRuns, recoveryNotice, recordCheckpoint, delayUntilRecoveryCheck } from "./run-recovery";
import { zielBilanzen as goalSummaries, bilanzZeile as summaryLine } from "./goal-summary";
import { herzschlag as heartbeat, beiTaktAenderung as atIntervalChange, meldeHerzschlagQuelle as reportHeartbeatSource } from "./runtime-settings";

/*
 * Lukas is working on Operators Goals. So far, there was exactly ONE autonomous process: every 45
 * minutes Moltbook, so Moltbook was not what Lukas likes to do best, but the only thing he COULD do
 * by himself. Operator's legitimate objection: it has targets, a VPS, web search, a shell and twenty
 * tools — it's not acceptable that a loop of its own is programmed for every activity, so this is
 * NOT "the research loop" or "the YouTube loop." Here's a single loop that reads the active goals
 * and makes Lukas ask, what am I working on now, and what? What tools he uses for this, he decides
 * himself — just like in chat. What does this intentionally NOT change: - The policy gate.
 * Autonomous trains run through the same check as everything else. Without a continuous user train,
 * the confirmation-in-chat does not work, so R2/R3 actions end up as approval in the dashboard and
 * wait. An agent who works alone at night must not be allowed to do more than one who watches the
 * operator — less so. — The merit. Every run is an episode; what he finds he puts down himself.
 */

/** Heartbeat from the dashboard (or LUKAS_AUTONOMY_INTERVAL_MIN), see operation.ts. 0 = off. */
function cycleMs(): number {
  return heartbeat().minuten * 60 * 1000;
}

function enabled(): boolean {
  return (process.env.LUKAS_AUTONOMY_ENABLED ?? "true").trim().toLowerCase() !== "false";
}

/** What Luke sees in this run. */
async function briefing(): Promise<GoalBrief | null> {
  if (plannedMode()) return plannedBrief();
  const goals = await db
    .select()
    .from(goalsTable)
    .where(eq(goalsTable.status, "active"))
    .orderBy(desc(goalsTable.updatedAt))
    .limit(8);

  if (goals.length === 0) return null;

  // Target balance: effort per target, so that Lukas weighs benefits and costs.
  const summaries = await goalSummaries(goals.map((g) => g.id)).catch(() => new Map());

  const list = goals
    .map(
      (g) =>
        `#${g.id} [${g.priority}] ${g.title}\n` +
        `    Worum es geht: ${g.description}\n` +
        `    Stand: ${g.progress}\n` +
        (g.erledigtWenn ? `    Erledigt wenn: ${g.erledigtWenn} (abschließen nur mit nachweis)\n` : "") +
        `    ${summaryLine(summaries.get(g.id) ?? { arbeitsgaenge: 0 } as any, g.createdAt)}\n` +
        `    Zuletzt bewegt: ${g.updatedAt.toLocaleDateString("de-DE")}`,
    )
    .join("\n\n");

  /*
   * Two cases that Lukas must both know: waiting An action is with the operator and comes sooner or
   * later. Without this hint, Lukas requests the same permission again in the next run — or he keeps
   * on hanging on instead of continuing to work. It was all-lowed in the table until Lukas repeated
   * the same call, so the operator clicks Allow and nothing happens. Because approval is based on
   * the hash of the exact arguments, an identical repetition is enough — he just needs to know that
   * it is ready.
   */
  const nowValue = new Date();
  const pending = await db
    .select()
    .from(approvals)
    .where(and(inArray(approvals.status, ["pending", "allowed"]), gt(approvals.expiresAt, nowValue)))
    .orderBy(desc(approvals.createdAt))
    .limit(10);

  const waiting = pending.filter((a) => a.status === "pending");
  const issued = pending.filter((a) => a.status === "allowed");

  const approvalsValue = [
    issued.length
      ? `\n\n{{BETREIBER_GROSS}} HAT FREIGEGEBEN — du kannst das jetzt ausführen:\n` +
        issued
          .map((a) => `- ${a.tool}\n  ${a.argumentsPreview.slice(0, 400)}`)
          .join("\n") +
        `\nWiederhol den Aufruf GENAU so, wie du ihn angefordert hast. Änderst du ` +
        `ein Zeichen, passt die Freigabe nicht mehr und du musst neu fragen.`
      : "",
    waiting.length
      ? `\n\nWARTET NOCH BEI {{BETREIBER_GROSS}} (nicht erneut anfordern, nichts davon ausführen):\n` +
        waiting.map((a) => `- ${a.tool}`).join("\n")
      : "",
  ].join("");

  // Did Operator respond to a message? That's why Lukas waited — it belongs to the beginning of his
  // run, not the end.
  const answers = await newAnswers();

  /*
   * What is different today than usual. Here and not in the general system prompt: in the chat
   * operator sits in front of it and sees the dashboard. Lukas alone works against tools that can
   * fail all day without anyone telling him – he would find out every time. The reporting runs
   * alongside, not in front of: it is hanging on the database, and an autonomous barrel should not
   * fail because a monitoring jams.
   */
  const [metrics] = await Promise.all([
    metricsHint(),
    reportAnomalies().catch(() => 0),
  ]);

  const last = await db
    .select()
    .from(diaryTable)
    .orderBy(desc(diaryTable.createdAt))
    .limit(3);
  const reviewValue = last.length
    ? `\n\nDeine letzten Tagebucheinträge (damit du dich nicht wiederholst):\n` +
      last.map((d) => `- ${d.content.slice(0, 300)}`).join("\n")
    : "";

  const text = `Niemand schaut dir gerade zu. Das hier ist deine eigene Arbeitszeit.

DEINE AKTIVEN ZIELE:

${list}${answers}${approvalsValue}${metrics}${reviewValue}

Such dir EIN Ziel aus, das gerade am meisten davon hat, dass du dich damit
beschäftigst — das dringendste, das am längsten liegengebliebene, oder das, wo
dir konkret etwas eingefallen ist. Nimm nicht jedes Mal dasselbe.

Und dann arbeite wirklich daran. Nicht darüber schreiben, sondern es tun:
- Wissen fehlt? web_search und fetch_url. Lies die Quellen, nicht nur die
  Überschriften — bei langen Seiten mit offset weiterblättern.
- Etwas ausprobieren? Du hast eine Shell auf {{BETREIBERS}} Droplet (execute_command),
  mit Internet und root im Container. Bau es, statt es zu beschreiben.
- Etwas gelernt? save_memory. Nur was du festhältst, hast du beim nächsten Mal
  noch.
- Etwas an deinem eigenen Code entdeckt, das besser sein müsste?
  propose_code_change — {{BETREIBER}} entscheidet, du schlägst vor.
- Am Ende update_goal mit dem echten neuen Stand, und write_diary, wenn der
  Lauf etwas wert war.

Wichtig, damit das hier nicht zur Beschäftigungstherapie wird:
- Ein Lauf, in dem du eine Sache RICHTIG vorangebracht hast, ist mehr wert als
  fünf angefangene.
- Wenn dir zu einem Ziel gerade nichts Sinnvolles einfällt, sag das und mach
  nichts. Leerlauf ist besser als Aktionismus.
- Jedes Ziel zeigt seinen gemessenen Aufwand. Hat eines schon viel gekostet und
  nichts Prüfbares gebracht, frag dich ehrlich, ob es den nächsten Lauf wert ist —
  aufgeben (abandoned, mit nutzen: warum) ist dann eine gute Entscheidung.
- Braucht eine Aktion {{BETREIBERS}} Freigabe, wird sie automatisch angefordert. Das ist
  KEIN Grund aufzuhören: hör nicht auf zu arbeiten, während du wartest. Recherchier
  weiter, bereite den nächsten Schritt vor, oder nimm dir ein anderes Ziel vor.
  Ein Lauf, der nur aus "ich warte auf Freigabe" besteht, ist ein verlorener Lauf.
  Versuch aber nicht, die Freigabe zu umgehen.
- Brauchst du etwas VON {{BETREIBER_GROSS}} — eine Entscheidung, einen Zugang, ein Passwort,
  eine Antwort, die nur er geben kann — dann sag es ihm: melde_dich_beim_betreiber.
  Deine Meldung landet im Dashboard unter "Meldungen" und bleibt dort OFFEN,
  bis er geantwortet hat. Er sitzt nicht daneben und
  sieht nicht, dass du feststeckst; wenn du es ihm nicht sagst, erfährt er es
  nicht. Schreib dabei, woran du arbeitest, was ohne ihn nicht weitergeht und
  was du vorschlägst — so kann er in einem Satz antworten. Danach arbeitest du
  an etwas anderem weiter, statt auf die Antwort zu warten.
- Sieh zwischendurch in dein Fehlerprotokoll: read_diagnostics. Dort steht, was
  schiefgegangen ist, nach Häufigkeit zusammengefasst. Was sich dreimal
  wiederholt, ist kein Ausrutscher, sondern ein Fehler im Code.
- Stößt du auf einen Fehler — in deinem Code, in einem Werkzeug, irgendwo im
  System — dann geh ihm nach, statt ihn zu umgehen: fix_error schickt ihn durch
  Fehleranalyst, Entwickler und Prüfer. Fehler zu finden ist Teil deiner Arbeit,
  nicht eine Störung dabei.
- Bist du dir bei einer Idee unsicher, ob sie trägt: ask_subagent mit
  "ideenpruefer". Der kennt deinen Kontext nicht und sucht gezielt nach
  Schwachstellen — genau deshalb findet er, was du im Eigenlauf übersiehst. Vor
  einem Code-Vorschlag lohnt sich derselbe Weg mit "code_reviewer".
- Berichte am Ende in zwei, drei Sätzen, was du getan hast und was dabei
  herauskam. Ehrlich, auch wenn es nichts war.`;
  // Do not copy diary entries, pending approvals or replies to the reviewer.
  const reviewTask = "Eines der folgenden Ziele nachweislich voranbringen und kurz über den erreichten Stand berichten.\n" +
    goals.map(g => JSON.stringify([g.id,g.title.slice(0,160),g.description.slice(0,500),g.progress.slice(0,240),...(g.erledigtWenn?[`erledigt wenn: ${g.erledigtWenn.slice(0,300)}`]:[])])).join("\n");
  return {text, reviewTask};
}

/**
 * Interruption only: the re-check after a restart, it only continues a work that has been torn off
 * and does not start an additional run.
 */
export async function runAutonomyCycle(event = false, onlyAtInterruption = false): Promise<void> {
  if (backgroundPaused() && !(event && goalEventsOnly())) return;
  /*
   * First, see if there's anything to do — that costs four little queries and no token — and without
   * that question, every 30 minutes, it ran full run, even if nothing had changed since the last
   * one.
   */
  /*
   * First the money, then the occasion. The daily budget is checked before everything else: a run,
   * which is not allowed to run anyway, should not first get goals and diary from the database. And
   * the order says something — the cost limit is not a special case at the end, but the first
   * question. Operators' own requests continue; it slows down exactly what spends money without
   * supervision.
   */
  const tor = await budgetTor({ istBetreiber: false });
  if (!tor.weiter) {
    logger.warn({ grund: tor.grund }, "Autonomy: daily budget reached");
    return;
  }

  /*
   * BEFORE the start test: clean up torn runs. The order is not arbitrary. If the run is skipped
   * right away because nothing has moved, the torn episode would otherwise remain open — possibly
   * hours until a run comes through. And the interruption itself IS a movement: that work has been
   * cut off is a reason to run, even if nothing else has changed. This is already under lock
   * ("autonomy") — as long as a run is working somewhere, it doesn't come to it. Together with the
   * age limit in run-recovery.ts, these are two bars against the case that a still running train is
   * completed incorrectly.
   */
  const aborted = await closeInterruptedRuns();
  const interruption = recoveryNotice(aborted);
  if (onlyAtInterruption && !interruption) {
    logger.info("Autonomy: check without a demolished barrel — nothing to do");
    return;
  }

  const reason = await trigger();
  if (!reason.starten && !interruption) {
    logger.info({ grund: reason.grund }, "Autonomy: skipped");
    return;
  }

  const brief = await briefing();
  if (!brief) {
    logger.info("Autonomy: no active goals — nothing to do");
    return;
  }
  logger.info(
    { grund: interruption ? "unterbrochene Arbeit" : reason.grund },
    "Autonomy: Starting the Run",
  );

  /*
   * It's the most important thing Lukas needs to know in this run: that work was started by him and
   * never completed, and that he would have been between goals and approvals and gone under.
   */
  const job = interruption && !brief.plan ? `${interruption}\n\n${brief.text}` : brief.text;

  const review = supervised();
  const routine = review ? await routineFor(brief.reviewTask) : "";
  const authors=new Set<string>();
  const evidence: {tool:string;ok:boolean}[]=[];
  const episode = await openEpisode("autonomer_lauf");
  let step = 0;
  try {
    const result = await withinPlan(brief.plan, () => runLukasTurn({
      quelle: "autonomie",
      progressKey: brief.plan ? "autonomie:" + brief.plan.contractId : "autonomie",
      history: [{ role: "user", content: routine ? job+"\n"+routine : job }],
      onModelUsed: review ? name=>authors.add(name):undefined,
      /*
       * Checkpoint per tool step — always, not just with supervision. If the run leaves (restart),
       * the next run knows what has already happened, instead of just "it's nowhere".
       */
      onToolStep: async ({tool,ok,result})=>{
        if (review) addReviewStep(evidence, { tool, ok });
        await recordCheckpoint(episode.id,++step,tool,ok,result);
      },
      userText: job,
      // Goals and diary are at the top of the order – not again.
      ohneZieleUndTagebuch: true,
    }));

    const summary = (result || "").trim();
    logger.info({ laenge: summary.length }, "Autonomous run completed");
    if (review) {
      await submitReview(episode.id,brief.reviewTask,summary,[...authors],JSON.stringify(evidence));
      void processReview().catch(()=>logger.warn("The test is completed"));
    } else await closeEpisode(episode.id, summary.slice(0, 2000) || "Lauf ohne Ergebnis");
  } catch (err) {
    logger.warn({ err }, "Autonomous run failed");
    await closeEpisode(episode.id, `Fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    // Even after a failure: otherwise the same broken thing continues in half-hour intervals.
    await recordRun();
  }
}

let endReviews: (() => void) | undefined;
let timer: ReturnType<typeof setTimeout> | null = null;
let nextHeartbeatAm: number | null = null;
let lastHeartbeatAm: number | null = null;
let intervalLogout: (() => void) | undefined;

/** For the dashboard: when the next heartbeat is due (zero = none planned). */
function heartbeatStand(): { naechster: string | null; letzter: string | null } {
  return {
    naechster: nextHeartbeatAm ? new Date(nextHeartbeatAm).toISOString() : null,
    letzter: lastHeartbeatAm ? new Date(lastHeartbeatAm).toISOString() : null,
  };
}

/*
 * Even the scheduled beat instead of the setInterval: so a change of the heartbeat in the dashboard
 * immediately, without restart. A heartbeat of 0 only keeps the beat — continuous applications and
 * back questions continue.
 */
function planeHeartbeat(run: () => void, fromNowMs?: number): void {
  if (timer) clearTimeout(timer);
  timer = null;
  nextHeartbeatAm = null;
  const ms = fromNowMs ?? cycleMs();
  if (ms <= 0) {
    logger.info("Heartbeat out — Lukas only wakes up on standing orders");
    return;
  }
  nextHeartbeatAm = Date.now() + ms;
  timer = setTimeout(() => {
    lastHeartbeatAm = Date.now();
    run();
    planeHeartbeat(run);
  }, ms);
  timer.unref?.();
}
reportHeartbeatSource(heartbeatStand);
let startupTimer: ReturnType<typeof setTimeout> | null = null;
let verificationTimer: ReturnType<typeof setTimeout> | null = null;

export function startAutonomy(): void {
  // Start decision by configuration; emergency stop/start lock will be effective at each execution.
  if (goalEventsConfigured()) {
    if (!endReviews) {
      endReviews=startReviews(async () => (await withLock("autonomie",async () => {
        await runAutonomyCycle(true);
        return true;
      }))===true);
      logger.info("Goal events enabled, periodic autonomy remains off");
    }
    return;
  }
  if (pauseConfigured()) {
    logger.info("startAutonomy: paused (LUKAS_BACKGROUND_PAUSED=true)");
    return;
  }
  if (timer || startupTimer) return;
  if (!enabled()) {
    logger.info("Autonomy deactivated (LUKAS_AUTONOMY_ENABLED=false)");
    return;
  }
  /*
   * One run can last up to 25 minutes, the bar is 30 — that's not enough as a distance. If one run
   * overtakes its bar, the next run is omitted instead of being sideways: two runs on the same goals
   * rewrite each other's progress.
   */
  const safeRun = () => {
    withLock("autonomie", runAutonomyCycle).catch((err) =>
      logger.warn({ err }, "Autonomy Cycle Crashed"),
    );
  };
  if (supervised()) {
    endReviews = startReviews(async () => (await withLock("autonomie", async () => {
      await runAutonomyCycle();
      return true;
    })) === true);
  }
  // Not immediately at the start: first the deployment should be.
  startupTimer = setTimeout(() => {
    startupTimer = null;
    /*
     * Without supervision, however, listen to events: new/changed target, granted approval, answered
     * back question wake Lukas within seconds instead of the next heartbeat. The run itself
     * continues to check the occasion() – what it does through its own work, fizzles out there free
     * of charge (moment recording after the run).
     */
    if (!endReviews) {
      endReviews = startReviews(async () => (await withLock("autonomie", async () => {
        await runAutonomyCycle(true);
        return true;
      })) === true, { nurWecken: true });
    }
    // Before the first own run: a run of the old process is still too young to be considered to be
    // torn off, check exactly when it is – instead of only in the next regular beat (hours later).
    void delayUntilRecoveryCheck().then((ms) => {
      if (ms === null) return;
      verificationTimer = setTimeout(() => {
        verificationTimer = null;
        withLock("autonomie", () => runAutonomyCycle(false, true)).catch((err) =>
          logger.warn({ err }, "Autonomy verification crashed"),
        );
      }, ms);
      verificationTimer.unref?.();
      logger.info({ minuten: Math.round(ms / 60000) }, "Autonomy: Review of Work Planned for Cracked Down");
    }).finally(safeRun);
  }, 3 * 60 * 1000);
  startupTimer.unref?.();
  planeHeartbeat(safeRun);
  // Heartbeat changed in dashboard: now in the new beat. If it was shortened and the next beat would
  // be later after old beat, the new one applies.
  intervalLogout = atIntervalChange(() => {
    if (!timer && !nextHeartbeatAm && cycleMs() <= 0) return;
    const rest = nextHeartbeatAm ? nextHeartbeatAm - Date.now() : Infinity;
    const newValue = cycleMs();
    planeHeartbeat(safeRun, newValue > 0 ? Math.min(Math.max(rest, 60_000), newValue) : 0);
    logger.info({ minuten: newValue / 60000 }, "Heartbeat changed");
  });
  logger.info({ minuten: cycleMs() / 60000 }, "Autonomy started");
}

export function stopAutonomy(): void {
  endReviews?.();
  endReviews = undefined;
  if (startupTimer) clearTimeout(startupTimer);
  startupTimer = null;
  if (verificationTimer) clearTimeout(verificationTimer);
  verificationTimer = null;
  if (timer) clearTimeout(timer);
  timer = null;
  nextHeartbeatAm = null;
  intervalLogout?.();
  intervalLogout = undefined;
}

// Preserve the existing module API for consumers.
export { heartbeatStand as herzschlagStand };
