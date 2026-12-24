// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// One policy per isolated installation. Existing deployments without these
// settings keep their previous permissions. An explicit empty list denies all.
function list(name, valid) {
  const raw = process.env[name];
  if (raw === undefined) return new Set(valid);
  const items = raw.split(",").map(x => x.trim()).filter(Boolean);
  if (items.length === 1 && items[0] === "none") return new Set();
  if (items.some(x => !valid.includes(x))) throw Error("Invalid " + name);
  return new Set(items);
}
const legacy = ["mail", "meeting", "project", "slack", "teams", "mcp"];
// Google connections require explicit enrollment, including on legacy installations.
const plugins = process.env.ENTERPRISE_ENABLED_PLUGINS === undefined
  ? new Set(legacy)
  : list("ENTERPRISE_ENABLED_PLUGINS", [...legacy, "gmail", "drive"]);
const providers = list("ENTERPRISE_KEY_PROVIDERS", ["openai", "google", "anthropic"]);
export const pluginEnabled = kind => plugins.has(kind);
export const keyEnabled = provider => providers.has(provider);
