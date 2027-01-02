// SPDX-License-Identifier: AGPL-3.0-only
// Deployment configuration only. A single capability per isolated installation.
export function parseSensitiveProfile(raw: string | undefined) {
  if (raw === undefined) return "legacy";
  if (raw === "broker" || raw === "none" || raw === "sandbox" || raw === "browser" || raw === "wallet") return raw;
  throw Error("Invalid LUKAS_SENSITIVE_PROFILE");
}
export const sensitiveProfile = parseSensitiveProfile(process.env.LUKAS_SENSITIVE_PROFILE);

export function profileBlocks(tool: string, profile = sensitiveProfile): boolean {
  if (profile === "legacy") return false;
  switch (tool) {
    case "execute_on_host": return true;
    case "cloud_computer":
    case "execute_command":
    case "reset_sandbox": return profile !== "sandbox";
    case "browser_do":
    case "browser_uebergabe": return profile !== "broker" && profile !== "browser";
    case "wallet": return profile !== "broker" && profile !== "wallet";
    default: return false;
  }
}
