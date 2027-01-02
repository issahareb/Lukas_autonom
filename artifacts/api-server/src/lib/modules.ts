// SPDX-License-Identifier: AGPL-3.0-only
import { adapterEnabled } from "./optional-tools";

// Installation input selects static groups only. Tool names never become module paths.
export const definitions = {
  phone: ["ruf_an", "telefon_hinweis", "telefon_status", "telefon_einrichtung", "telefon_kontakte", "plane_rueckruf", "storniere_rueckruf", "rueckruf_status"],
  sms: ["send_sms"],
  mail: ["email_send", "email_read", "email_search"],
  media: ["motion_video"],
  browser: ["browser_do", "browser_uebergabe", "browse_page"],
  wallet: ["wallet"],
  sandbox: ["execute_command", "execute_on_host", "reset_sandbox", "cloud_computer"],
  github: ["github_list_repos", "github_search_code", "github_read_path", "read_code_proposal", "propose_code_change"],
  trading: ["get_trading_stats"],
  web: ["fetch_url", "web_search"],
  analytics: ["lese_website_kennzahlen", "website_diagnose"],
  social: ["get_moltbook_activity"],
  skills: ["skill_lesen", "skill_entwerfen", "skill_importieren"],
  character: ["write_diary", "feel", "set_status", "set_expression"],
  knowledge: ["firmenwissen_lesen", "firmenwissen_speichern"],
  workspace: ["check_observation", "check_schedule"],
  mcp: ["mcp_call", "mcp_find_tool"],
  inbox: ["lese_meldungen", "lese_anfragen", "melde_dich_beim_betreiber"],
  development: ["fix_error"],
  whatsapp: [],
  push: [],
  voice: [],
  publicChat: [],
  campaigns: [],
  shadow: [],
} as const;
export type ModuleName = keyof typeof definitions;
const keys = Object.keys(definitions) as ModuleName[];
const owners = new Map<string,ModuleName>();
for (const group of keys) for (const name of definitions[group]) {
  if (owners.has(name)) throw Error("Duplicate tool registration");
  owners.set(name,group);
}
export function parseModules(raw: string | undefined) {
  if (raw === undefined || raw === "all") return new Set(keys);
  if (raw === "core") return new Set<ModuleName>();
  const selected = new Set<ModuleName>();
  for (const part of raw.split(",")) {
    const name = keys.find(k => k === part.trim());
    if (!name || selected.has(name)) throw Error("Invalid LUKAS_MODULES");
    selected.add(name);
  }
  return selected;
}
declare const __LUKAS_BUILT_MODULES__: string;
const installed = parseModules(typeof __LUKAS_BUILT_MODULES__ === "undefined" ? undefined : __LUKAS_BUILT_MODULES__);
const selected = process.env.LUKAS_MODULES === undefined || process.env.LUKAS_MODULES === "all"
  ? installed : parseModules(process.env.LUKAS_MODULES);
for (const name of selected) if (!installed.has(name)) throw Error("Module missing from the installed build");
export function moduleEnabled(name: ModuleName) {
  return selected.has(name) && ((name !== "github" && name !== "trading") || adapterEnabled(name));
}
export const moduleRevision = keys.filter(moduleEnabled).sort().join(",");
export function moduleFor(tool:string) {
  return tool.startsWith("mcp__") ? "mcp" : owners.get(tool);
}
export const coreTools = new Set(["frage_betreiber", "save_memory", "query_memory", "lies_ergebnis", "plane_dauerauftrag", "create_goal", "update_goal", "schedule_goal", "ask_subagent", "list_subagents", "create_subagent", "read_usage", "read_diagnostics"]);
export function toolEnabled(tool:string) {
  const name = moduleFor(tool);
  return name ? moduleEnabled(name) : coreTools.has(tool);
}
