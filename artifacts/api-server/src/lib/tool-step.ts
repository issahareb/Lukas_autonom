// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { protectWorkspaceText, workspaceLogInput } from "./workspace-safety";
import type { ToolStep } from "@workspace/db";
const MAX = 4000;
const bounded = (value: string) => value.length > MAX ? `${value.slice(0, MAX)}\n\n[… ${value.length - MAX} weitere Zeichen]` : value;
export function toolStep(tool: string, input: Record<string, unknown>, result: string, ok: boolean, ms: number): ToolStep {
  return { tool: protectWorkspaceText(tool), input: bounded(workspaceLogInput(input, 2)), result: bounded(protectWorkspaceText(result)), ok, ms };
}
