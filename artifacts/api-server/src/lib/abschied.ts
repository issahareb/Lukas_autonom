// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Railway sends a SIGTERM to EVERY deployment and a SIGKILL shortly afterwards — and Node ends
 * immediately at SIGTERMS without finishing anything, which is cut off in the middle of the
 * sentence: - A running chat response. The browser is hanging on an SSE line that goes silent
 * without a word; in the dashboard, the question is without answer. - A database write. The episode
 * remains open, the message unsaved. - A tool call that costs money right now. The model's answer
 * comes in when there's no one left to read it — it's paid anyway. The sequence here is the usual
 * order, and the order is the whole point: 1. If you've set a course, don't send any more requests —
 * before we even start mining. 2 TAKTGEBER AUS. No new autonomous run, no new Moltbook cycle.
 * Starting a new 25-minute run while we’re dead in 10 seconds would be pure money burning. 3.NO NEW
 * RELATIONS. server.close() doesn’t take anything new, but it ends up running. 4. The deadline is
 * less than what the operator is willing to do (railway: about 30 seconds), because a SIGKILL in the
 * middle of the room would be worse than a slightly too early cut. And finally, maybe someone else
 * will write beforehand, and what's NOT happening here is waiting for a 25-minute autonomous run. No
 * one can do that. It's going to go — but the lock from run-lock.ts is hanging on the database
 * connection, so it's going into the process, and the next beat, it's just going to restart instead
 * of being blocked forever.
 */
import type { Server } from "node:http";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { verbrauchLeeren } from "./verbrauch-quelle";

let wirGehen = false;

/** Is a shutdown happening? The health sample asks. */
export function istImAbschied(): boolean {
  return wirGehen;
}

export function richteAbschiedEin(
  server: Server,
  taktgeberStoppen: () => void | Promise<void>,
): void {
  const frist = Number(process.env.LUKAS_SHUTDOWN_MS ?? 20_000);

  const abschied = (signal: string) => {
    if (wirGehen) {
      // The second signal is: it rushes. Then without further waiting.
      logger.warn({ signal }, "Second signal — immediate end");
      process.exit(0);
    }
    wirGehen = true;
    logger.info({ signal, fristMs: frist }, "Shutdown initiated");

    let gestoppt: Promise<void>;
    try {
      gestoppt = Promise.resolve(taktgeberStoppen()).catch((err) => {
        logger.warn({ err }, "Background connections could not be cleanly terminated");
      });
    } catch (err) {
      logger.warn({ err }, "Clocks could not be terminated cleanly");
      gestoppt = Promise.resolve();
    }

    /*
     * If a Keep Alive connection remains, server.close() waits forever — and forever is here: until
     * SIGKILL, the very hard termination we wanted to avoid.
     */
    const notaus = setTimeout(() => {
      logger.warn("Time limit expired — remaining connections separated");
      server.closeAllConnections?.();
      pool.end().catch(() => {});
      process.exit(0);
    }, frist);
    notaus.unref();

    server.close(() => {
      logger.info("All requests terminated — language connections closed");
      gestoppt
        .then(() => verbrauchLeeren())
        .then(() => pool.end())
        .catch((err) => logger.warn({ err }, "The pool did not close cleanly"))
        .finally(() => { clearTimeout(notaus); process.exit(0); });
    });

    /*
     * If you don't do anything, you immediately disconnect, and without that, a single browser with
     * an open keep-alive will stop you from saying goodbye, and it won't affect ongoing requests,
     * including the SSE line of a chat.
     */
    server.closeIdleConnections?.();
  };

  process.on("SIGTERM", () => abschied("SIGTERM"));
  process.on("SIGINT", () => abschied("SIGINT"));

  /*
   * A TERMINATED database link error — the provider disconnects at night, a network hitter — arrives
   * at the pool as an error, and node stops the process without listeners. This was a real crash
   * cause without any connection to a request: the server was simply gone, and in the log nothing
   * but the restart was written.
   */
  pool.on("error", (err) => {
    logger.warn({ err }, "Error on a idle database connection — Pool replaces it");
  });

  /*
   * And the two cases where Node dies wordlessly, not to go on as if nothing had happened — but to
   * keep in the record where he died. A crash without a reason is unfixable.
   */
  process.on("unhandledRejection", (grund) => {
    logger.error({ err: grund }, "Untreated Promise Rejection");
  });
  process.on("uncaughtException", (err) => {
    logger.error({ err }, "Untreated exception — process ends");
    // Do NOT continue here: after an untreated exception, the state of the process is unknown.
    // Restart is more honest.
    process.exit(1);
  });
}
