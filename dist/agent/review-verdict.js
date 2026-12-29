// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { toolArguments } from "./strict-json.js";
const reasons = ["ok", "incomplete", "unsupported", "contradiction"];
export function reviewVerdict(raw, allowed) {
    const value = raw.length <= 4096 ? toolArguments(raw) : undefined;
    const reason = reasons.find((reason) => value?.reason === reason);
    const routine = value?.routine;
    if (!value ||
        !reason ||
        typeof value.pass !== "boolean" ||
        (reason === "ok") !== value.pass ||
        Object.keys(value).sort().join() !== "pass,reason,routine" ||
        !Array.isArray(routine) ||
        routine.length < 2 ||
        routine.length > 5 ||
        new Set(routine).size !== routine.length ||
        !routine.every((step) => typeof step === "string" && Object.hasOwn(allowed, step)))
        throw Error("Invalid review");
    return { pass: value.pass, reason, routine };
}
export function reviewComplete(reason) {
    return ["completed", "stop", "end_turn", "stop_sequence"].includes(reason?.toLowerCase() ?? "");
}
