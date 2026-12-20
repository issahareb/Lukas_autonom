// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Request, Response } from "express";
import { pool } from "@workspace/db";
import { createDevelopmentService } from "@workspace/lukas-core/development/service";
import { gleicherToken } from "../middlewares/safeguards";
import { selbststartGesperrt } from "../lib/emergency-stop-state";
import { ladeNotstopp } from "../lib/emergency-stop";
import { budgetTor } from "../lib/daily-budget";

export const development = createDevelopmentService(pool, "personal", {
  allowed: async (owner) => owner === "operator" && !!process.env.LUKAS_API_TOKEN?.trim(),
  canRun: async () => !selbststartGesperrt() && !(await ladeNotstopp()).aktiv,
  async beforeAttempt() {
    if (selbststartGesperrt() || !(await budgetTor()).weiter) throw Error("Development unavailable");
    return async () => {};
  },
});

export async function developmentRoute(req: Request & { rawBody?: Buffer }, res: Response) {
  res.set("Cache-Control", "private, no-store");
  // Even the development-mode authentication exception must never allow cloud spending.
  const key = process.env.LUKAS_API_TOKEN?.trim();
  const header = req.headers.authorization;
  if (!key || !header?.startsWith("Bearer ") || !gleicherToken(header.slice(7).trim(), key)) {
    res.status(401).json({ error: "denied" });
    return;
  }
  if ((req.rawBody?.length ?? 0) > 16384) {
    res.status(413).json({ error: "request-too-large" });
    return;
  }
  const reply = await development.handle(
    "operator",
    req.method,
    req.path.slice("/development".length),
    req.rawBody?.toString("utf8"),
  );
  res.status(reply.status).json(reply.body);
}
