// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { plannedMode, plannedBrief, type GoalBrief } from "./goal-planner";
import { withinPlan } from "@workspace/lukas-core/verbrauch/goal-budget";
import { addReviewStep, routineFor, submitReview, startReviews, processReview } from "./autonomy-review";
import { backgroundPaused, supervised, goalEventsOnly, pauseKonfiguriert, goalEventsKonfiguriert } from "./background-pause";
import { db } from "@workspace/db";
import { goalsTable, diaryTable, approvals } from "@workspace/db";
import { eq, desc, and, gt, inArray } from "drizzle-orm";
import { runLukasTurn } from "./lukas-brain";
import { openEpisode, closeEpisode } from "./memory-writer";
import { logger } from "./logger";
import { neueAntworten } from "./melden";
import { anlass, laufNotiert } from "./autonomie-anlass";
import { mitSperre } from "./lauf-sperre";
import { budgetTor } from "./tagesbudget";
import { kennzahlenHinweis, meldeAuffaelligkeiten } from "./kennzahlen";
import { abgerisseneLaeufeAbschliessen, unterbrechungsHinweis, notiereSchritt, wartezeitBisAbrissPruefbar } from "./lauf-wiederaufnahme";
import { zielBilanzen, bilanzZeile } from "./ziel-bilanz";
import { herzschlag, beiTaktAenderung, meldeHerzschlagQuelle } from "./betrieb";

/*
 * Lukas arbeitet an Betreibers Zielen.
 *
 * Bis hierher gab es genau EINEN autonomen Ablauf: alle 45 Minuten Moltbook.
 * Damit war Moltbook nicht das, was Lukas am liebsten tut, sondern das
 * Einzige, was er von sich aus tun KONNTE. Betreibers berechtigter Einwand: er hat
 * Ziele, ein VPS, Websuche, eine Shell und zwanzig Werkzeuge — es kann nicht
 * sein, dass fuer jede Taetigkeit erst eine eigene Schleife programmiert wird.
 *
 * Deshalb ist hier NICHT "die Recherche-Schleife" oder "die YouTube-Schleife".
 * Hier steht eine einzige Schleife, die die aktiven Ziele liest und Lukas
 * fragen laesst: woran arbeite ich jetzt, und womit? Welche Werkzeuge er dafuer
 * nimmt, entscheidet er selbst — genau wie im Chat.
 *
 * Was das absichtlich NICHT aendert:
 *  - Das Policy-Gate. Autonome Zuege laufen durch dieselbe Pruefung wie alles
 *    andere. Ohne laufenden Nutzerzug greift die Bestaetigung-im-Chat nicht,
 *    also landen R2/R3-Aktionen als Freigabe im Dashboard und warten. Ein
 *    Agent, der nachts allein arbeitet, darf nicht mehr duerfen als einer, dem
 *    Betreiber zusieht — eher weniger.
 *  - Das Gedaechtnis. Jeder Lauf ist eine Episode; was er findet, legt er
 *    selbst ab.
 */

/** Herzschlag aus dem Dashboard (oder LUKAS_AUTONOMY_INTERVAL_MIN), siehe betrieb.ts. 0 = aus. */
function zyklusMs(): number {
  return herzschlag().minuten * 60 * 1000;
}

function enabled(): boolean {
  return (process.env.LUKAS_AUTONOMY_ENABLED ?? "true").trim().toLowerCase() !== "false";
}

/** Was Lukas in diesem Lauf vor sich sieht. */
async function briefing(): Promise<GoalBrief | null> {
  if (plannedMode()) return plannedBrief();
  const goals = await db
    .select()
    .from(goalsTable)
    .where(eq(goalsTable.status, "active"))
    .orderBy(desc(goalsTable.updatedAt))
    .limit(8);

  if (goals.length === 0) return null;

  // Zielbilanz: Aufwand je Ziel, damit Lukas Nutzen und Kosten abwaegt.
  const bilanzen = await zielBilanzen(goals.map((g) => g.id)).catch(() => new Map());

  const list = goals
    .map(
      (g) =>
        `#${g.id} [${g.priority}] ${g.title}\n` +
        `    Worum es geht: ${g.description}\n` +
        `    Stand: ${g.progress}\n` +
        (g.erledigtWenn ? `    Erledigt wenn: ${g.erledigtWenn} (abschließen nur mit nachweis)\n` : "") +
        `    ${bilanzZeile(bilanzen.get(g.id) ?? { arbeitsgaenge: 0 } as any, g.createdAt)}\n` +
        `    Zuletzt bewegt: ${g.updatedAt.toLocaleDateString("de-DE")}`,
    )
    .join("\n\n");

  /*
   * Freigaben.
   *
   * Zwei Faelle, die Lukas beide kennen muss:
   *
   *  wartend  Eine Aktion liegt bei Betreiber und kommt frueher oder spaeter. Ohne
   *           diesen Hinweis fordert Lukas dieselbe Freigabe im naechsten Lauf
   *           erneut an — oder er bleibt daran haengen, statt weiterzuarbeiten.
   *
   *  erteilt  Und das war eine echte Luecke: eine erteilte Freigabe wurde von
   *           NIEMANDEM aufgegriffen. Sie lag als "allowed" in der Tabelle, bis
   *           Lukas zufaellig denselben Aufruf wiederholte. Betreiber klickt also
   *           "Erlauben" und nichts passiert. Weil die Freigabe am Hash der
   *           exakten Argumente haengt, genuegt eine identische Wiederholung —
   *           er muss nur wissen, dass sie bereitliegt.
   */
  const jetzt = new Date();
  const offen = await db
    .select()
    .from(approvals)
    .where(and(inArray(approvals.status, ["pending", "allowed"]), gt(approvals.expiresAt, jetzt)))
    .orderBy(desc(approvals.createdAt))
    .limit(10);

  const wartend = offen.filter((a) => a.status === "pending");
  const erteilt = offen.filter((a) => a.status === "allowed");

  const freigaben = [
    erteilt.length
      ? `\n\n{{BETREIBER_GROSS}} HAT FREIGEGEBEN — du kannst das jetzt ausführen:\n` +
        erteilt
          .map((a) => `- ${a.tool}\n  ${a.argumentsPreview.slice(0, 400)}`)
          .join("\n") +
        `\nWiederhol den Aufruf GENAU so, wie du ihn angefordert hast. Änderst du ` +
        `ein Zeichen, passt die Freigabe nicht mehr und du musst neu fragen.`
      : "",
    wartend.length
      ? `\n\nWARTET NOCH BEI {{BETREIBER_GROSS}} (nicht erneut anfordern, nichts davon ausführen):\n` +
        wartend.map((a) => `- ${a.tool}`).join("\n")
      : "",
  ].join("");

  // Hat Betreiber auf eine Meldung geantwortet? Das ist der Grund, warum Lukas
  // gewartet hat — es gehoert an den Anfang seines Laufs, nicht ans Ende.
  const antworten = await neueAntworten();

  /*
   * Was heute anders laeuft als sonst.
   *
   * Hier und nicht im allgemeinen Systemprompt: im Chat sitzt Betreiber davor und
   * sieht das Dashboard. Allein arbeitet Lukas gegen Werkzeuge, die schon den
   * ganzen Tag scheitern koennen, ohne dass es ihm jemand sagt — er wuerde es
   * jedes Mal aufs Neue herausfinden.
   *
   * Das Melden laeuft daneben, nicht davor: es haengt an der Datenbank, und
   * ein autonomer Lauf soll nicht ausfallen, weil eine Ueberwachung klemmt.
   */
  const [kennzahlen] = await Promise.all([
    kennzahlenHinweis(),
    meldeAuffaelligkeiten().catch(() => 0),
  ]);

  const letzte = await db
    .select()
    .from(diaryTable)
    .orderBy(desc(diaryTable.createdAt))
    .limit(3);
  const rueckblick = letzte.length
    ? `\n\nDeine letzten Tagebucheinträge (damit du dich nicht wiederholst):\n` +
      letzte.map((d) => `- ${d.content.slice(0, 300)}`).join("\n")
    : "";

  const text = `Niemand schaut dir gerade zu. Das hier ist deine eigene Arbeitszeit.

DEINE AKTIVEN ZIELE:

${list}${antworten}${freigaben}${kennzahlen}${rueckblick}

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
 * nurBeiUnterbrechung: die Nachpruefung nach einem Neustart. Sie setzt nur
 * eine abgerissene Arbeit fort und startet sonst keinen zusaetzlichen Lauf.
 */
export async function runAutonomyCycle(event = false, nurBeiUnterbrechung = false): Promise<void> {
  if (backgroundPaused() && !(event && goalEventsOnly())) return;
  /*
   * Erst nachsehen, ob es etwas zu tun gibt — das kostet vier kleine Abfragen
   * und kein Token. Ohne diese Frage lief alle 30 Minuten ein voller Lauf,
   * auch wenn sich seit dem letzten nichts geaendert hatte.
   */
  /*
   * Erst das Geld, dann der Anlass.
   *
   * Das Tagesbudget wird VOR allem anderen geprueft: ein Lauf, der ohnehin
   * nicht laufen darf, soll nicht vorher noch Ziele und Tagebuch aus der
   * Datenbank holen. Und die Reihenfolge sagt etwas — die Kostengrenze ist
   * kein Sonderfall am Ende, sondern die erste Frage.
   *
   * Betreibers eigene Anfragen laufen weiter; gebremst wird genau das, was ohne
   * Aufsicht Geld ausgibt.
   */
  const tor = await budgetTor({ istBetreiber: false });
  if (!tor.weiter) {
    logger.warn({ grund: tor.grund }, "Autonomie: Tagesbudget erreicht");
    return;
  }

  /*
   * VOR der Anlass-Pruefung: abgerissene Laeufe aufraeumen.
   *
   * Die Reihenfolge ist nicht beliebig. Wird der Lauf gleich uebersprungen,
   * weil sich nichts bewegt hat, bliebe die abgerissene Episode sonst weiter
   * offen — moeglicherweise Stunden, bis zufaellig ein Lauf durchkommt. Und
   * die Unterbrechung selbst IST eine Bewegung: dass Arbeit abgeschnitten
   * wurde, ist ein Grund zu laufen, auch wenn sich sonst nichts geaendert hat.
   *
   * Das hier laeuft bereits unter mitSperre("autonomie") — solange irgendwo
   * ein Lauf arbeitet, kommt es gar nicht dran. Zusammen mit der
   * Altersgrenze in lauf-wiederaufnahme.ts sind das zwei Riegel gegen den
   * Fall, dass ein noch laufender Zug faelschlich abgeschlossen wird.
   */
  const abgebrochen = await abgerisseneLaeufeAbschliessen();
  const unterbrechung = unterbrechungsHinweis(abgebrochen);
  if (nurBeiUnterbrechung && !unterbrechung) {
    logger.info("Autonomie: Nachprüfung ohne abgerissenen Lauf — nichts zu tun");
    return;
  }

  const grund = await anlass();
  if (!grund.starten && !unterbrechung) {
    logger.info({ grund: grund.grund }, "Autonomie: übersprungen");
    return;
  }

  const brief = await briefing();
  if (!brief) {
    logger.info("Autonomie: keine aktiven Ziele — nichts zu tun");
    return;
  }
  logger.info(
    { grund: unterbrechung ? "unterbrochene Arbeit" : grund.grund },
    "Autonomie: Lauf startet",
  );

  /*
   * Der Hinweis steht GANZ OBEN im Auftrag, nicht am Ende. Er ist das
   * Wichtigste, was Lukas in diesem Lauf wissen muss: dass Arbeit von ihm
   * angefangen und nie abgeschlossen wurde. Unten haette er zwischen Zielen
   * und Freigaben gestanden und waere untergegangen.
   */
  const auftrag = unterbrechung && !brief.plan ? `${unterbrechung}\n\n${brief.text}` : brief.text;

  const review = supervised();
  const routine = review ? await routineFor(brief.reviewTask) : "";
  const authors=new Set<string>();
  const evidence: {tool:string;ok:boolean}[]=[];
  const episode = await openEpisode("autonomer_lauf");
  let schritt = 0;
  try {
    const result = await withinPlan(brief.plan, () => runLukasTurn({
      quelle: "autonomie",
      progressKey: brief.plan ? "autonomie:" + brief.plan.contractId : "autonomie",
      history: [{ role: "user", content: routine ? auftrag+"\n"+routine : auftrag }],
      onModelUsed: review ? name=>authors.add(name):undefined,
      /*
       * Checkpoint je Werkzeugschritt — immer, nicht nur mit Aufsicht. Reisst der
       * Lauf ab (Neustart), weiss der naechste Lauf, was schon passiert ist,
       * statt nur "es steht nirgends".
       */
      onToolStep: async ({tool,ok,result})=>{
        if (review) addReviewStep(evidence, { tool, ok });
        await notiereSchritt(episode.id,++schritt,tool,ok,result);
      },
      userText: auftrag,
      // Ziele und Tagebuch stehen oben im Auftrag — nicht noch einmal.
      ohneZieleUndTagebuch: true,
    }));

    const summary = (result || "").trim();
    logger.info({ laenge: summary.length }, "Autonomer Lauf abgeschlossen");
    if (review) {
      await submitReview(episode.id,brief.reviewTask,summary,[...authors],JSON.stringify(evidence));
      void processReview().catch(()=>logger.warn("Prüfung wird nachgeholt"));
    } else await closeEpisode(episode.id, summary.slice(0, 2000) || "Lauf ohne Ergebnis");
  } catch (err) {
    logger.warn({ err }, "Autonomer Lauf fehlgeschlagen");
    await closeEpisode(episode.id, `Fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    // Auch nach einem Fehlschlag: sonst laeuft dieselbe kaputte Sache im
    // Halbstundentakt weiter.
    await laufNotiert();
  }
}

let endReviews: (() => void) | undefined;
let timer: ReturnType<typeof setTimeout> | null = null;
let naechsterHerzschlagAm: number | null = null;
let letzterHerzschlagAm: number | null = null;
let taktAbmelden: (() => void) | undefined;

/** Fuer das Dashboard: wann der naechste Herzschlag faellig ist (null = keiner geplant). */
export function herzschlagStand(): { naechster: string | null; letzter: string | null } {
  return {
    naechster: naechsterHerzschlagAm ? new Date(naechsterHerzschlagAm).toISOString() : null,
    letzter: letzterHerzschlagAm ? new Date(letzterHerzschlagAm).toISOString() : null,
  };
}

/*
 * Selbst nachplanender Takt statt setInterval: so wirkt eine Aenderung des
 * Herzschlags im Dashboard sofort, ohne Neustart. Ein Herzschlag von 0 haelt
 * nur den Takt an — Dauerauftraege und Rueckfragen laufen weiter.
 */
function planeHerzschlag(lauf: () => void, abJetztMs?: number): void {
  if (timer) clearTimeout(timer);
  timer = null;
  naechsterHerzschlagAm = null;
  const ms = abJetztMs ?? zyklusMs();
  if (ms <= 0) {
    logger.info("Herzschlag aus — Lukas wacht nur noch bei Daueraufträgen auf");
    return;
  }
  naechsterHerzschlagAm = Date.now() + ms;
  timer = setTimeout(() => {
    letzterHerzschlagAm = Date.now();
    lauf();
    planeHerzschlag(lauf);
  }, ms);
  timer.unref?.();
}
meldeHerzschlagQuelle(herzschlagStand);
let startupTimer: ReturnType<typeof setTimeout> | null = null;
let nachpruefTimer: ReturnType<typeof setTimeout> | null = null;

export function startAutonomy(): void {
  // Startentscheidung nach Konfiguration; Not-Stopp/Startsperre greifen bei jeder Ausfuehrung.
  if (goalEventsKonfiguriert()) {
    if (!endReviews) {
      endReviews=startReviews(async () => (await mitSperre("autonomie",async () => {
        await runAutonomyCycle(true);
        return true;
      }))===true);
      logger.info("Goal events enabled, periodic autonomy remains off");
    }
    return;
  }
  if (pauseKonfiguriert()) {
    logger.info("startAutonomy: pausiert (LUKAS_BACKGROUND_PAUSED=true)");
    return;
  }
  if (timer || startupTimer) return;
  if (!enabled()) {
    logger.info("Autonomie deaktiviert (LUKAS_AUTONOMY_ENABLED=false)");
    return;
  }
  /*
   * Unter Sperre. Ein Lauf darf bis zu 25 Minuten dauern, der Takt betraegt
   * 30 — das reicht nicht als Abstand. Ueberholt ein Lauf seinen Takt, wird
   * der naechste ausgelassen statt danebengestellt: zwei Laeufe an denselben
   * Zielen schreiben sich gegenseitig den Fortschritt um.
   */
  const safeRun = () => {
    mitSperre("autonomie", runAutonomyCycle).catch((err) =>
      logger.warn({ err }, "Autonomie-Zyklus abgestürzt"),
    );
  };
  if (supervised()) {
    endReviews = startReviews(async () => (await mitSperre("autonomie", async () => {
      await runAutonomyCycle();
      return true;
    })) === true);
  }
  // Nicht sofort beim Start: erst soll das Deployment stehen.
  startupTimer = setTimeout(() => {
    startupTimer = null;
    /*
     * Ohne Aufsicht trotzdem auf Ereignisse hoeren: neues/geaendertes Ziel,
     * erteilte Freigabe, beantwortete Rueckfrage wecken Lukas innerhalb von
     * Sekunden statt erst beim naechsten Herzschlag. Der Lauf selbst prueft
     * weiter anlass() — was er durch eigene Arbeit ausloest, verpufft dort
     * kostenlos (Momentaufnahme nach dem Lauf).
     */
    if (!endReviews) {
      endReviews = startReviews(async () => (await mitSperre("autonomie", async () => {
        await runAutonomyCycle(true);
        return true;
      })) === true, { nurWecken: true });
    }
    // Vor dem ersten eigenen Lauf: ist ein Lauf des alten Prozesses noch zu
    // jung, um als abgerissen zu gelten, genau dann nachpruefen, wenn er es
    // ist — statt erst im naechsten regulaeren Takt (Stunden spaeter).
    void wartezeitBisAbrissPruefbar().then((ms) => {
      if (ms === null) return;
      nachpruefTimer = setTimeout(() => {
        nachpruefTimer = null;
        mitSperre("autonomie", () => runAutonomyCycle(false, true)).catch((err) =>
          logger.warn({ err }, "Autonomie-Nachprüfung abgestürzt"),
        );
      }, ms);
      nachpruefTimer.unref?.();
      logger.info({ minuten: Math.round(ms / 60000) }, "Autonomie: Nachprüfung auf abgerissene Arbeit geplant");
    }).finally(safeRun);
  }, 3 * 60 * 1000);
  startupTimer.unref?.();
  planeHerzschlag(safeRun);
  // Herzschlag im Dashboard geaendert: ab jetzt im neuen Takt. Wurde er
  // verkuerzt und waere der naechste Schlag nach altem Takt spaeter, gilt der neue.
  taktAbmelden = beiTaktAenderung(() => {
    if (!timer && !naechsterHerzschlagAm && zyklusMs() <= 0) return;
    const rest = naechsterHerzschlagAm ? naechsterHerzschlagAm - Date.now() : Infinity;
    const neu = zyklusMs();
    planeHerzschlag(safeRun, neu > 0 ? Math.min(Math.max(rest, 60_000), neu) : 0);
    logger.info({ minuten: neu / 60000 }, "Herzschlag geändert");
  });
  logger.info({ minuten: zyklusMs() / 60000 }, "Autonomie gestartet");
}

export function stopAutonomy(): void {
  endReviews?.();
  endReviews = undefined;
  if (startupTimer) clearTimeout(startupTimer);
  startupTimer = null;
  if (nachpruefTimer) clearTimeout(nachpruefTimer);
  nachpruefTimer = null;
  if (timer) clearTimeout(timer);
  timer = null;
  naechsterHerzschlagAm = null;
  taktAbmelden?.();
  taktAbmelden = undefined;
}
