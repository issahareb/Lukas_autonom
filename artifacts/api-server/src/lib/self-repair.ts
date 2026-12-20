// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { backgroundPaused, pauseKonfiguriert as pauseConfigured } from "./background-pause";
import { fehlerGruppen as errorGroups, recordDebugEvent, type Fehlergruppe as FaultGroup } from "./debug-log";
import { fixError } from "./subagents";
import { runLukasTurn } from "./lukas-brain";
import { logger } from "./logger";
import { mitSperre as withLock } from "./run-lock";

/*
 * Finding errors without anyone reporting them, the repair chain was well built and still had a gap:
 * it only fixes what someone gives it, it doesn't notice anything. And Lukas couldn't give her
 * anything either, because his error log read exactly one spot — the dashboard. He was blind to his
 * own mistakes. This is the solution in front of it: every few hours, check what happens, send the
 * most common error through the chain and present the result to Lukas, who decides whether it
 * becomes a proposal for operators. Why "recurring" and not "everyone": a single error can be a slip
 * — a network hunter, a page that just wasn't there. What RETURNS is a bug in the code, which is
 * worth the work of three employees.
 */

const SCOPE = "selbstheilung";

/** How many same mistakes are worth it. */
const THRESHOLD = Number(process.env.LUKAS_HEILUNG_SCHWELLE ?? 3);

/** How far back is looked. */
const WINDOW_HOURS = Number(process.env.LUKAS_HEILUNG_FENSTER_H ?? 24);

const CYCLE_MS = Number(process.env.LUKAS_HEILUNG_INTERVALL_MIN ?? 120) * 60 * 1000;

/*
 * What's been worked on: Without the date, the same chain would run every two hours for the same
 * error — three model calls per round, for a result that operator already has as a proposal. In
 * memory and with expiration: after a restart or a day, he may try again, because perhaps the
 * proposal was rejected and the error persists.
 */
const processed = new Map<string, number>();
const LOCK_MS = Number(process.env.LUKAS_HEILUNG_SPERRE_H ?? 24) * 3600 * 1000;

function alreadyProcessed(signature: string): boolean {
  const when = processed.get(signature);
  if (when === undefined) return false;
  if (Date.now() - when > LOCK_MS) {
    processed.delete(signature);
    return false;
  }
  return true;
}

/**
 * To pick out the most rewarding mistake: often enough, not yet worked, and not from self-healing
 * itself.
 */
async function nextError(): Promise<FaultGroup | null> {
  /*
   * Excluding your own mistakes, and this is not a detail: the chain itself fails, it logs it — and
   * the next run would examine the mistake that arose in the investigation. A loop that feeds
   * itself.
   */
  const groups = await errorGroups(WINDOW_HOURS, [SCOPE]);
  return (
    groups.find((g) => g.anzahl >= THRESHOLD && !alreadyProcessed(g.signatur)) ?? null
  );
}

async function runSelfRepair(): Promise<void> {
  if (backgroundPaused()) return;
  let group: FaultGroup | null = null;
  try {
    group = await nextError();
  } catch (err) {
    logger.warn({ err }, "Self-Healing: Error log not readable");
    return;
  }

  if (!group) {
    logger.info("Self-Healing: Nothing That Is Increasing — Good So");
    return;
  }

  processed.set(group.signatur, Date.now());
  logger.info(
    { scope: group.scope, anzahl: group.anzahl },
    "Self-Healing: Recurrent Error Found, Chain Runs",
  );

  try {
    const reviews = await fixError(
      group.beispiel,
      `Dieser Fehler ist in den letzten ${WINDOW_HOURS} Stunden ${group.anzahl}× ` +
        `aufgetreten, im Bereich "${group.scope}". Zuletzt: ${group.zuletzt}. ` +
        `Niemand hat ihn gemeldet — er ist im Fehlerprotokoll aufgefallen.`,
    );

    /*
     * And now Lukas. It's not the chain that decides what happens to the result, but he — just like
     * an error — reports the operator.
     */
    await runLukasTurn({
      userText: `Wiederkehrender Fehler: ${group.beispiel.slice(0, 200)}`,
      history: [
        {
          role: "user",
          content:
            `Niemand hat dich darum gebeten — dir ist in deinem eigenen Fehlerprotokoll ` +
            `aufgefallen, dass sich etwas häuft, und du hast es untersuchen lassen.\n\n` +
            `DER FEHLER (${group.anzahl}× in ${WINDOW_HOURS} Stunden, Bereich "${group.scope}"):\n` +
            `${group.beispiel}\n\n` +
            `${reviews}\n\n` +
            `Entscheide jetzt:\n` +
            `- Überzeugt dich die Änderung? Dann mach einen propose_code_change daraus, ` +
            `damit {{BETREIBER}} sie annehmen kann. Schreib in die Begründung, dass DU den Fehler ` +
            `bemerkt hast, nicht er.\n` +
            `- Widersprechen sich die drei? Dann liegt dort das eigentliche Problem — ` +
            `schick die Kette mit dem Widerspruch als Kontext noch einmal los.\n` +
            `- Brauchst du dafür etwas von {{BETREIBER}}, das du nicht selbst herausfinden kannst: ` +
            `melde_dich_beim_betreiber.\n` +
            `- Ist es kein echter Fehler, sondern erwartetes Verhalten? Dann sag das in ` +
            `einem Satz und lass es gut sein. Nicht jede Meldung ist ein Defekt.`,
        },
      ],
    });
  } catch (err) {
    logger.warn({ err, signatur: group.signatur }, "Self-healing failed");
    recordDebugEvent(SCOPE, err);
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;

function startSelfRepair(): void {
  if (pauseConfigured()) {
    logger.info("StartSelf-Healing: paused (LUKAS_BACKGROUND_PAUSED=true)");
    return;
  }
  if (timer || startupTimer) return;
  if ((process.env.LUKAS_HEILUNG_ENABLED ?? "true").trim().toLowerCase() === "false") {
    logger.info("Self-healing deactivated (LUKAS_HEALING_ENABLED=false)");
    return;
  }
  if (timer) return;

  // In lock, self-healing makes advances, two runs for the same error are called two advances for
  // the very same line.
  const run = () => {
    withLock("selbstheilung", runSelfRepair).catch((err) =>
      logger.warn({ err }, "Self-Healing Crashed"),
    );
  };

  // Not immediately at the start: first some operation should have taken place, otherwise he
  // examines the errors of the previous deploy.
  startupTimer = setTimeout(() => { startupTimer = null; run(); }, 10 * 60 * 1000);
  timer = setInterval(run, CYCLE_MS);
  logger.info({ alleMinuten: CYCLE_MS / 60000, schwelle: THRESHOLD }, "Self-healing actively");
}

function stopSelfRepair(): void {
  if (startupTimer) clearTimeout(startupTimer);
  startupTimer = null;
  if (timer) clearInterval(timer);
  timer = null;
}

// Preserve the existing module API for consumers.
export { nextError as naechsterFehler };
export { runSelfRepair as runSelbstheilung };
export { startSelfRepair as startSelbstheilung };
export { stopSelfRepair as stopSelbstheilung };
