// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import { INFRA_RESERVE } from "../../../../lib/lukas-core/src/development/project";
import { uuid } from "../../../../lib/lukas-core/src/development/policy";
import { railwayCommandProvider } from "../../../../lib/lukas-core/src/development/railway";
import { emergencyStopActive } from "./emergency-stop-state";

export function commandScope(env = process.env) {
  const {
    LUKAS_COMMAND_PROJECT_ID: projectId = "",
    LUKAS_COMMAND_ENVIRONMENT_ID: environmentId = "",
    LUKAS_COMMAND_PROJECT_TOKEN: token = "",
    LUKAS_COMMAND_DAILY_MICROUSD: limit = "",
  } = env;
  if (env.LUKAS_EXECUTION_BACKEND?.trim().toLowerCase() !== "railway" ||
    !uuid.test(projectId) || !uuid.test(environmentId) ||
    [env.RAILWAY_PROJECT_ID, env.LUKAS_LAB_PROJECT_ID].some(id => id?.toLowerCase() === projectId.toLowerCase()) ||
    [env.RAILWAY_ENVIRONMENT_ID, env.LUKAS_LAB_ENVIRONMENT_ID].some(id => id?.toLowerCase() === environmentId.toLowerCase()) ||
    !/^[a-zA-Z0-9_.-]{24,512}$/.test(token) ||
    [env.RAILWAY_TOKEN, env.RAILWAY_API_TOKEN, env.LUKAS_LAB_PROJECT_TOKEN].includes(token) ||
    !/^[1-9]\d{0,8}$/.test(limit) || Number(limit) < INFRA_RESERVE) return null;
  return {projectId, environmentId, token, limit: Number(limit)};
}

// A singleton across app replicas. Never store command text or credentials.
// An uncertain create or destroy keeps the slot closed across app restarts.
const schema = `CREATE TABLE IF NOT EXISTS lukas_railway_commands (
  singleton boolean PRIMARY KEY CHECK (singleton),
  day date NOT NULL, reserved bigint NOT NULL CHECK (reserved >= 0),
  operation uuid, sandbox_id text, started_at timestamptz NOT NULL
)`;
const admission = `INSERT INTO lukas_railway_commands AS current_run
  (singleton, day, reserved, operation, started_at)
  VALUES (true, (now() AT TIME ZONE 'UTC')::date, $1, $2, now())
  ON CONFLICT (singleton) DO UPDATE SET
    reserved = CASE WHEN current_run.day < EXCLUDED.day THEN EXCLUDED.reserved
                    ELSE current_run.reserved + EXCLUDED.reserved END,
    day = EXCLUDED.day, operation = EXCLUDED.operation, started_at = now()
  WHERE current_run.operation IS NULL AND current_run.sandbox_id IS NULL
    AND (current_run.day < EXCLUDED.day OR current_run.reserved + EXCLUDED.reserved <= $3)`;

export async function runRailwayCommand(command: string, timeout: number, signal?: AbortSignal,
  makeProvider = railwayCommandProvider) {
  const scope = commandScope();
  if (!scope) throw Error("Railway commands need a separate project, scoped token and daily budget. No host fallback.");
  if (!command.trim() || command.includes("\0") || Buffer.byteLength(command) > 65536 ||
    !Number.isInteger(timeout) || timeout < 1 || timeout > 280) throw Error("Invalid Railway command or timeout.");
  const stop = new AbortController();
  const cancellation = AbortSignal.any([stop.signal, AbortSignal.timeout((timeout + 90) * 1000), ...(signal ? [signal] : [])]);
  const checkStop = () => { if (emergencyStopActive()) stop.abort(); };
  const guard = () => { checkStop(); cancellation.throwIfAborted(); };
  const timer = setInterval(checkStop, 250);
  timer.unref();
  let status = "Railway command preflight failed. Check the dedicated empty environment and project token.";
  try {
    guard();
    const provider = makeProvider(scope);
    await provider.preflight(cancellation);
    guard();
    const { pool } = await import("@workspace/db");
    await pool.query(schema);
    const id = randomUUID();
    guard();
    status = "Railway command blocked. Check the daily budget or pending sandbox cleanup.";
    const slot = await pool.query(admission, [INFRA_RESERVE, id, scope.limit]);
    if (slot.rowCount !== 1) throw Error();
    const clear = async () => {
      const result = await pool.query("UPDATE lukas_railway_commands SET operation=NULL, sandbox_id=NULL WHERE operation=$1", [id]);
      if (result.rowCount !== 1) throw Error();
    };
    if (emergencyStopActive() || cancellation.aborted) {
      await clear();
      throw Error();
    }
    status = "Railway creation unconfirmed. New commands paused pending cleanup.";
    const box = await provider.create();
    if (!box.id) throw Error();
    try {
      status = "Railway command interrupted or unavailable. No host fallback.";
      const saved = await pool.query("UPDATE lukas_railway_commands SET sandbox_id=$2 WHERE operation=$1", [id, box.id]);
      if (saved.rowCount !== 1) throw Error();
      guard();
      return await box.run(command, timeout, cancellation);
    } finally {
      // Cleanup must still run after abort, stop or timeout.
      const prior = status;
      status = "Railway cleanup unconfirmed. New commands paused pending cleanup.";
      await provider.destroy(box.id);
      await clear();
      status = prior;
    }
  } catch {
    // Provider errors can contain request headers and user input.
    throw Error(status);
  } finally {
    clearInterval(timer);
  }
}
