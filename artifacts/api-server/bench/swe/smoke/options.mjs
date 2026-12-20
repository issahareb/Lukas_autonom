// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { parseArgs } from "node:util";

export function selectTasks(args, available) {
  const { values } = parseArgs({ args, options: {
    check: { type: "boolean" }, live: { type: "boolean" }, only: { type: "string" },
    // Legacy flags are still accepted for existing automation.
    pruefen: { type: "boolean" }, nur: { type: "string" },
  } });
  const check = Boolean(values.check || values.pruefen);
  if (check === Boolean(values.live)) {
    throw new Error("Choose either --check (offline) or --live (allows model calls).");
  }
  const ids = (values.only ?? values.nur)?.split(",");
  if (ids?.some(id => !available.some(task => task.id === id))) {
    throw new Error("Unknown or empty task ID.");
  }
  return { check, tasks: available.filter(task => !ids || ids.includes(task.id)) };
}
