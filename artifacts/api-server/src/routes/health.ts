// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Two questions that are not the same — and both have been answered with the same "ok" before.
 * /healthz — Does the process LIVE? Must be cheap: a switch asks this every second, and a health
 * sample, which loads even the database, turns over under load first and thus solves the restart
 * that it is supposed to prevent. /readyz — CAN he work right now? This is where the database is
 * actually touched, and before that, the server cheerfully reported "ok" while every single request
 * failed on a dead database; in the dashboard, everything looked green, and when it shuts down,
 * /healthz 503 reports BEFORE anything is mined. That is the real purpose of the detour: to stop
 * sending requests while we can still answer them.
 */
import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { istImAbschied as isShuttingDown } from "../lib/farewell";
import { lukasRolle as lukasRole, instanzBusVerbunden as instanceBusConnected } from "../lib/instance-bus";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  if (isShuttingDown()) {
    res.status(503).json({ status: "shutting_down" });
    return;
  }
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/readyz", async (_req, res) => {
  if (isShuttingDown()) {
    res.status(503).json({ status: "shutting_down" });
    return;
  }
  const started = Date.now();
  try {
    /*
     * Without it, the sample will last as long as the broken database — and a health sample that
     * doesn't respond is worse than one that says "no."
     */
    await Promise.race([
      pool.query("SELECT 1"),
      new Promise((_, sourceValue) => setTimeout(() => sourceValue(new Error("Zeitüberschreitung")), 3000)),
    ]);
    res.json({ status: "ok", datenbankMs: Date.now() - started, rolle: lukasRole(), instanzBus: instanceBusConnected() });
  } catch (err) {
    res.status(503).json({
      status: "degraded",
      datenbank: err instanceof Error ? err.message : String(err),
    });
  }
});

export default router;
