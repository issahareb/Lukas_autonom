// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";
import {
  reviewSchema,
  category,
  checkDraft,
  learned,
  pickReviewer,
  remember,
} from "./supervision";
import {
  backgroundPaused,
  supervised,
  goalEventsOnly,
} from "./background-pause";
import { budgetTor } from "./tagesbudget";
import { logger } from "./logger";

const scope = "personal/autonomy";
const q = pool.query.bind(pool);
export const personalSchema =
  reviewSchema +
  `
CREATE TABLE IF NOT EXISTS lukas_review_queue(
 episode integer PRIMARY KEY REFERENCES lukas_episodes ON DELETE CASCADE,
 task text NOT NULL,draft text NOT NULL,authors text[] NOT NULL,evidence text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),claimed_at timestamptz);
CREATE TABLE IF NOT EXISTS lukas_wake(
 id boolean PRIMARY KEY DEFAULT true CHECK(id), changed_at timestamptz NOT NULL,
 next_at timestamptz NOT NULL DEFAULT now(),pending boolean NOT NULL);
CREATE OR REPLACE FUNCTION lukas_signal_autonomy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO lukas_wake(id,changed_at,pending) VALUES(true,clock_timestamp(),true)
 ON CONFLICT(id) DO UPDATE SET changed_at=excluded.changed_at,pending=true;
 PERFORM pg_notify('lukas_autonomy','change');
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER lukas_goal_wake AFTER INSERT OR UPDATE OF title,priority,description,status ON lukas_goals FOR EACH ROW EXECUTE FUNCTION lukas_signal_autonomy();
CREATE OR REPLACE TRIGGER lukas_approval_wake AFTER UPDATE OF status ON lukas_approvals FOR EACH ROW WHEN(NEW.status='allowed' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION lukas_signal_autonomy();
CREATE OR REPLACE TRIGGER lukas_reply_wake AFTER UPDATE OF antwort ON lukas_meldungen FOR EACH ROW WHEN (NEW.antwort IS NOT NULL AND NEW.antwort IS DISTINCT FROM OLD.antwort) EXECUTE FUNCTION lukas_signal_autonomy();`;
export async function initReviews() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(7162055)");
    await client.query(personalSchema);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
export const routineFor = (task: string) => learned(q, scope, category(task));
export async function submitReview(
  episode: number,
  task: string,
  draft: string,
  authors: string[],
  evidence: string,
) {
  if (
    !authors.length ||
    !draft.trim() ||
    draft.length > 12000 ||
    task.length > 16000
  )
    throw Error("Review scope unavailable");
  // Persist the draft and close the open episode in one statement. Never replay tools.
  const r = await q(
    `WITH closed AS (UPDATE lukas_episodes SET ended_at=now(),summary='Prüfung ausstehend' WHERE id=$1 AND ended_at IS NULL AND kind='autonomer_lauf' RETURNING id)
 INSERT INTO lukas_review_queue(episode,task,draft,authors,evidence) SELECT id,$2,$3,$4,$5 FROM closed RETURNING episode`,
    [episode, task, draft, authors, evidence],
  );
  if (!r.rowCount) throw Error("Episode already finalized");
}
/*
 * Deterministische Vorpruefung — vor jedem bezahlten Pruefaufruf.
 *
 * Ein Bericht "Ziel vorangebracht" ohne einen einzigen erfolgreichen
 * Arbeitsschritt ist nicht pruefwuerdig, sondern widerlegt: Gefuehle,
 * Mimik, Status und Tagebuch sind keine Arbeit am Ziel. Dafuer braucht es
 * kein Modell. Gibt null zurueck, wenn das Modell urteilen soll.
 */
const KEINE_ARBEIT = new Set(["feel", "set_expression", "set_status", "write_diary", "melde_dich_beim_betreiber", "frage_betreiber", "query_memory", "skill_lesen", "lies_ergebnis"]);
type ReviewStep = { tool: string; ok: boolean };
const productive = (step: ReviewStep) => step.ok === true && !KEINE_ARBEIT.has(step.tool);

/** Retain recent outcomes and at least one successful work step if present.
 * Copy only the allowlisted fields, never arguments or customer content. */
export function addReviewStep(steps: ReviewStep[], step: ReviewStep) {
  steps.push({ tool: step.tool, ok: step.ok });
  if (steps.length <= 60) return;
  const keepFirst = productive(steps[0]) && !steps.slice(1).some(productive);
  steps.splice(keepFirst ? 1 : 0, 1);
}

export function vorpruefung(evidence: string): { pass: false; reason: "unsupported"; routine: ("outcome" | "sources")[]; reviewer: string; tokens: number; hinweis: string } | null {
  let schritte: { tool?: unknown; ok?: unknown }[];
  try { schritte = JSON.parse(evidence || "[]"); } catch { return null; }
  if (!Array.isArray(schritte)) return null;
  const arbeit = schritte.filter((s) => typeof s?.tool === "string" && !KEINE_ARBEIT.has(s.tool));
  if (arbeit.some((s) => s.ok === true)) return null;
  return {
    pass: false, reason: "unsupported", routine: ["outcome", "sources"], reviewer: "deterministisch", tokens: 0,
    hinweis: arbeit.length
      ? `Deterministisch abgelehnt: alle ${arbeit.length} Arbeitsschritte sind gescheitert, kein Beleg für Fortschritt.`
      : "Deterministisch abgelehnt: kein einziger Arbeitsschritt am Ziel, nur Bericht.",
  };
}
export async function processReview() {
  if (!supervised() || (backgroundPaused() && !goalEventsOnly())) return;
  // Never issue a second paid request after losing a worker mid-call.
  await q(`WITH stale AS (DELETE FROM lukas_review_queue WHERE claimed_at<now()-interval '2 minutes' OR created_at<now()-interval '24 hours' RETURNING episode)
 UPDATE lukas_episodes SET summary='Prüfung unterbrochen. Manuell abgleichen.' WHERE id IN (SELECT episode FROM stale)`);
  if (
    !(
      await q(
        "SELECT 1 FROM lukas_review_queue WHERE claimed_at IS NULL LIMIT 1",
      )
    ).rowCount
  )
    return;
  if (!(await budgetTor({ istBetreiber: false })).weiter) return;
  const job = (
    await q(
      `UPDATE lukas_review_queue SET claimed_at=now() WHERE episode=(SELECT episode FROM lukas_review_queue WHERE claimed_at IS NULL ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
    )
  ).rows[0];
  if (!job) return;
  try {
    const kind = category(job.task);
    const options = (process.env.LUKAS_REVIEW_MODELS || "")
      .split(",")
      .map((x) => x.trim())
      .filter(
        (x) =>
          !job.authors.some((a: string) => a.startsWith("local:")) ||
          x.startsWith("local:"),
      );
    const vorab = vorpruefung(job.evidence);
    const reviewer = vorab ? "deterministisch" : await pickReviewer(q, scope, kind, options, job.authors);
    const verdict = vorab ?? await checkDraft({ ...job, reviewer });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (
        !(
          await client.query(
            "DELETE FROM lukas_review_queue WHERE episode=$1 AND claimed_at IS NOT NULL RETURNING episode",
            [job.episode],
          )
        ).rowCount
      )
        throw Error("Review expired");
      // Only a measured model review belongs in the learning log, which
      // requires a positive token count. A zero-cost precheck is recorded
      // in the episode in this same transaction. Never invent a token.
      if (!vorab) {
        await remember(
          client.query.bind(client),
          scope,
          String(job.episode),
          kind,
          verdict,
        );
      }
      await client.query(
        "UPDATE lukas_episodes SET summary=$2,details=details || $3::jsonb WHERE id=$1",
        [
          job.episode,
          verdict.pass
            ? job.draft.slice(0, 2000)
            : "Prüfung abgelehnt. Zielerfüllung manuell prüfen.",
          JSON.stringify({ review: verdict.reason, reviewer, ...(vorab ? { hinweis: vorab.hinweis } : {}) }),
        ],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  } catch {
    await q(
      `WITH failed AS (DELETE FROM lukas_review_queue WHERE episode=$1 RETURNING episode) UPDATE lukas_episodes SET summary='Ungeprüft. Keine automatische Wiederholung.' WHERE id IN (SELECT episode FROM failed)`,
      [job.episode],
    );
    logger.warn("Autonomieprüfung nicht abgeschlossen");
  }
}
export async function claimWake() {
  return !!(
    await q(
      "UPDATE lukas_wake SET pending=false,next_at=now()+interval '5 minutes' WHERE pending AND next_at<=now() AND changed_at<=now()-interval '5 seconds' RETURNING id",
    )
  ).rowCount;
}
/**
 * Ereignis-Arbeiter: Ziel angelegt/geaendert, Freigabe erteilt, Rueckfrage
 * beantwortet → DB-Trigger → NOTIFY → Lauf (gedrosselt auf hoechstens alle
 * 5 Minuten, claimWake). Mit Aufsicht arbeitet er zusaetzlich die Pruefungen
 * ab; ohne (`nurWecken`) weckt er nur — damit Lukas auf solche Anlaesse nicht
 * bis zum naechsten Herzschlag (Standard 4,5 h) wartet.
 */
export function startReviews(run: () => Promise<boolean>, opts: { nurWecken?: boolean } = {}) {
  let stopped = false,
    busy = false,
    immediate: ReturnType<typeof setTimeout> | undefined;
  let release: (() => void) | undefined;
  const poll = async () => {
    if (
      stopped ||
      busy ||
      (backgroundPaused() && !goalEventsOnly()) ||
      (!supervised() && !opts.nurWecken)
    )
      return;
    busy = true;
    try {
      if (supervised()) await processReview();
      if (await claimWake()) {
        try {
          if (!(await run())) await q("UPDATE lukas_wake SET pending=true");
        } catch (e) {
          await q("UPDATE lukas_wake SET pending=true");
          throw e;
        }
      }
    } catch {
      logger.warn("Autonomieprüfung oder Ereignisverarbeitung unterbrochen");
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void poll(), 30000);
  timer.unref();
  void (async () => {
    await initReviews();
    if (stopped) return;
    const c = await pool.connect();
    if (stopped) {
      c.release();
      return;
    }
    const close = () => {
      if (release) {
        release = undefined;
        c.release(true);
      }
    };
    release = close;
    c.on("error", close);
    c.on("notification", () => {
      if (!immediate)
        immediate = setTimeout(() => {
          immediate = undefined;
          void poll();
        }, 5500);
    });
    try {
      await c.query("LISTEN lukas_autonomy");
      logger.info("Goal event worker listening");
      void poll();
    } catch {
      close();
    }
  })().catch(() => logger.warn("Ereigniswarteschlange nicht verfügbar"));
  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(immediate);
    release?.();
  };
}
