// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An operator selects this mode on a dedicated process. A server name
// provided by a task or by discovery cannot opt in.
export function isWorkspaceEndpoint(endpoint: URL): boolean {
  return process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" &&
    endpoint.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(endpoint.hostname) &&
    Number(endpoint.port) > 0 && endpoint.href === endpoint.origin + "/mcp";
}
