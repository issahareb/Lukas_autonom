// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libToolStepMessages as localizedCopy } from "../locales/de";
import { protectWorkspaceText, workspaceLogInput } from "./workspace-safety";
import type { ToolStep } from "@workspace/db";
const MAX = 4000;
const bounded = (value: string) => value.length > MAX ? localizedCopy.boundedMoreCharacters(`${value.slice(0, MAX)}`, `${value.length - MAX}`) : value;
export function toolStep(tool: string, input: Record<string, unknown>, result: string, ok: boolean, ms: number): ToolStep {
  if (tool === "cloud_computer") {
    // Keep source code, file bodies and terminal output out of saved progress cards.
    const kind = typeof input.kind === "string" && ["files","status","read","save","python","javascript","terminal","open","edit","setup","install","download","changes","snapshot","snapshots","review"].includes(input.kind)
      ? input.kind : "cloud_computer";
    let summary = "";
    if (result) {
      try {
        const value = JSON.parse(result);
        if (kind === "status" && ["running","stopped","sleeping","not_created"].includes(value?.state)) summary = value.state;
        else if (typeof value?.code === "number") summary = "Exit " + value.code;
      } catch { /* No raw transport reply or command text in a progress card. */ }
    }
    return { tool, input: kind, result: [kind,summary].filter(Boolean).join(" · "), ok, ms };
  }
  return { tool: protectWorkspaceText(tool), input: bounded(workspaceLogInput(input, 2)), result: bounded(protectWorkspaceText(result)), ok, ms };
}
