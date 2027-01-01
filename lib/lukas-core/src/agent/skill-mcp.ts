// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { pluginApp } from "../plugin-apps.ts";
import { requirement } from "./skill-requirements.ts";

// Only the deployment or the built-in provider directory can describe a server.
// Text from a workflow, a tool or the model may select an id, never a URL,
// command, credential, privilege, install option or trusted tool name.
export type Remote = { id:string; url:string; read:string[] };
export type Local = { id:string; source:"npm"|"pip"; pkg:string; bin:string; read:string[] };
export type Recipe = Remote | Local;
export const serverId = (s:unknown): s is string => typeof s==="string" &&
  /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s) && !s.includes("__");
export const toolId = (s:unknown): s is string => typeof s==="string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(s);

export function skillRecipe(id:string, raw=process.env.LUKAS_SKILL_MCP, access=process.env.LUKAS_MCP_ACCESS??"standard"): Recipe|undefined {
  if (!serverId(id) || access!=="standard" || process.env.LUKAS_ISOLATED_WORKSPACE==="workspace") return;
  const app = pluginApp(id);
  let rows:unknown;
  try { rows=JSON.parse(raw?.trim() || "[]"); } catch { return; }
  if (!Array.isArray(rows) || rows.length>128) return;
  const matches = rows.filter(r=>r?.id===id);
  if (!matches.length) return app?.url ? {id,url:app.url,read:[]} : undefined;
  if (matches.length!==1) return;
  const row=matches[0];
  if (!Array.isArray(row.read) || row.read.length>32 || !row.read.every(toolId) || new Set(row.read).size!==row.read.length) return;
  const keys=Object.keys(row).sort().join(",");
  if (keys==="id,read,url") {
    if (typeof row.url!=="string" || row.url.length>500 || (app && app.url!==row.url) ||
        !/^https:\/\/[a-z0-9.-]+(?:\/[a-zA-Z0-9._~+/-]*)?$/.test(row.url)) return;
    try {
      const url=new URL(row.url);
      if (!url.hostname.includes(".") || (url.href!==row.url && url.href!==row.url+"/")) return;
      return {id,url:url.href,read:row.read};
    } catch { return; }
  }
  if (app || keys!=="bin,id,pkg,read,source" || !row.read.length || typeof row.pkg!=="string" ||
      !toolId(row.bin) || !["npm","pip"].includes(row.source) || !requirement(row.source+":"+row.pkg)) return;
  if (!(row.source==="npm" ? /@\d+\.\d+\.\d+$/ : /==\d+(?:\.\d+){1,3}$/).test(row.pkg)) return;
  return {id,source:row.source,pkg:row.pkg,bin:row.bin,read:row.read};
}

// A verification request may inspect registration state, but it does not
// authorize provisioning a process or activating an external integration.
export function inspectWithoutSetup(text:string) {
  return /\b(?:status|connected|verbunden|verfügbar|available|nur prüfen|ohne installation|nichts ändern|nicht installieren|nicht einrichten|do not install|check only|no changes)\b/i.test(text);
}

export function unchanged(recipe:Recipe) {
  return JSON.stringify(recipe)===JSON.stringify(skillRecipe(recipe.id));
}
