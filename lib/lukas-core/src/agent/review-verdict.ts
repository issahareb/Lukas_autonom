// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { toolArguments } from "./strict-json.ts";

const reasons = ["ok", "incomplete", "unsupported", "contradiction"] as const;

export function reviewVerdict<K extends string>(
  raw: string,
  allowed: Record<K, string>,
) {
  const value = raw.length <= 4096 ? toolArguments(raw) : undefined;
  const reason = reasons.find((reason) => value?.reason === reason);
  const routine = value?.routine;
  if (
    !value ||
    !reason ||
    typeof value.pass !== "boolean" ||
    (reason === "ok") !== value.pass ||
    Object.keys(value).sort().join() !== "pass,reason,routine" ||
    !Array.isArray(routine) ||
    routine.length < 2 ||
    routine.length > 5 ||
    new Set(routine).size !== routine.length ||
    !routine.every(
      (step: unknown): step is K =>
        typeof step === "string" && Object.hasOwn(allowed, step),
    )
  )
    throw Error("Invalid review");
  return { pass: value.pass, reason, routine };
}

export function reviewComplete(reason: string | null) {
  return ["completed", "stop", "end_turn", "stop_sequence"].includes(
    reason?.toLowerCase() ?? "",
  );
}
