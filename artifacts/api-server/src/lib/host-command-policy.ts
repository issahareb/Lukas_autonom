// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Keep direct shell access independent of Docker management over SSH.
// Existing installations that omit this switch keep their current policy.
export function directSshBlocked(tool: string): boolean {
  const backend = process.env.LUKAS_EXECUTION_BACKEND?.trim().toLowerCase();
  if (backend === "railway") return tool === "execute_on_host" || tool === "reset_sandbox";
  if (tool !== "execute_command" && tool !== "execute_on_host") return false;
  const enabled = process.env.LUKAS_DIRECT_SSH_COMMANDS;
  if (enabled === undefined || enabled.trim().toLowerCase() === "true") return false;
  // The host backend uses nsenter with its own separate opt-in.
  return tool === "execute_on_host" ? backend !== "host" : backend === "ssh";
}

export const DIRECT_SSH_DENIAL =
  "Direct SSH commands are disabled by the execution backend or LUKAS_DIRECT_SSH_COMMANDS. Do not retry or bypass this restriction.";
