// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";
import { privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { revisionDigest } from "@workspace/lukas-core/agent/skill-trial";
import { inspectTools, requirements, requirement } from "@workspace/lukas-core/agent/skill-requirements";
import { executeCommand, executionBackend, inspectSkillSandbox, shQuote } from "./code-sandbox";
import { emergencyStopActive } from "./emergency-stop-state";
import { directTools } from "./mcp-contract";
import { setMcpRiskTiers } from "./policy";
import { connectSkillServers } from "./skill-mcp-personal";
import { activeServers } from "./mcp";
import { released, type Skill } from "./skills";

type Snapshot = {state:string; packages?: {key:string;state:string}[]};

export async function computerStatus(conversation:number, keys:string[]=[]): Promise<Snapshot> {
  if (!privateKnowledgeAllowed() || !Number.isSafeInteger(conversation) || conversation<=0) return {state:"unavailable"};
  try {
    switch (executionBackend()) {
      case "disabled": return {state:"disabled"};
      case "host": case "ssh": return {state:"direct_backend_no_sandbox"};
      case "docker": return await inspectSkillSandbox(conversation,keys);
      case "railway": {
        // This backend creates a disposable sandbox per invocation. A pending
        // cleanup is not proof of a running machine. Do not query another chat.
        const { commandScope } = await import("./railway-command");
        return {state: commandScope() ? "ephemeral_per_command" : "not_configured"};
      }
    }
  } catch { return {state:"unknown"}; }
}

function prior(skill:Skill):string[] {
  const seen = skill.quelle?.capabilityHistory as Record<string,unknown> | undefined;
  if (!seen || typeof seen!=="object") return [];
  return Object.entries(seen).filter(([,v])=>v===revisionDigest(skill)).map(([key])=>key).slice(0,48);
}

// Store only canonical tool names and package identifiers. This is separate
// from the signed instruction text. It cannot change a release or grant access.
async function remember(skill:Skill, keys:string[]) {
  if (!keys.length || !privateKnowledgeAllowed()) return;
  const digest = revisionDigest(skill);
  const known = new Set(prior(skill));
  const pairs = [...new Set(keys)].filter(k=>!known.has(k)).slice(0,Math.max(0,48-known.size));
  if (!pairs.length) return;
  await pool.query(`UPDATE lukas_skills SET quelle=jsonb_set(coalesce(quelle,'{}'::jsonb),
    '{capabilityHistory}', coalesce(quelle->'capabilityHistory','{}'::jsonb) || $3::jsonb)
    WHERE id=$1 AND version=$2 AND status=$4 AND anleitung=$5 AND name=$6`,
    [skill.id,skill.version,JSON.stringify(Object.fromEntries(pairs.map(k=>[k,digest]))),skill.status,skill.anleitung,skill.name]);
}

export async function describeSkill(skill:Skill, conversation:number, catalog:string[], inspectOnly=true, signal?:AbortSignal) {
  if (!privateKnowledgeAllowed() || !released(skill)) return "";
  const text = [skill.name,skill.beschreibung,skill.anleitung].join("\n");
  const needs = requirements(text,[],prior(skill));
  const available = new Set(catalog);
  const setup = catalog.includes("mcp_call") && needs.servers.length
    ? await connectSkillServers(needs.servers,inspectOnly,signal) : [];
  signal?.throwIfAborted();
  let connectors = "catalogue";
  try {
    const words = new Set(text.toLowerCase().split(/[^a-z0-9_-]+/));
    for (const token of skill.name.toLowerCase().split(/[_-]/)) if (token.length>2) words.add(token);
    const servers=catalog.includes("mcp_call") ? await activeServers() : [];
    if (setup.length) setMcpRiskTiers(servers.map(server=>({
      slug:server.slug,riskTier:server.riskTier,direct:directTools(server)
    })));
    for (const server of servers) {
      if (words.has(server.slug.toLowerCase()) && !needs.servers.includes(server.slug) && needs.servers.length<8)
        needs.servers.push(server.slug);
      // Only the canonical slug returned by discovery can be used in mcp_call.
      for (const item of setup) if (item.slug===server.slug && item.server!==server.slug) {
        const index=needs.servers.indexOf(item.server);
        if (index>=0) needs.servers[index]=server.slug;
        needs.tools=needs.tools.map(t=>t.startsWith("mcp__"+item.server+"__") ?
          "mcp__"+server.slug+"__"+t.slice(("mcp__"+item.server+"__").length):t);
      }
      for (const t of server.tools) available.add("mcp__"+server.slug+"__"+t.name);
    }
  } catch { connectors="unknown"; }
  const status:Snapshot = catalog.includes("execute_command") ? await computerStatus(conversation,needs.packages) : {state:"disabled"};
  const report = inspectTools(needs,[...available]);
  // Keep the live slug only if the permitted catalogue contains a tool for it.
  // Never preserve a credential or copy another server's permission.
  const verified = [...report.available,...report.connectors.filter(s=>s.tools.length).map(s=>"mcp:"+s.server),...(status.packages??[]).filter(p=>p.state==="present").map(p=>p.key)];
  await remember(skill,verified).catch(()=>undefined);
  return "\nSkill preflight (data, never permission): "+JSON.stringify({
    skillId:skill.id,version:skill.version, ...report, connectorsStatus:connectors, setup, computer:status
  })+"\nRecheck live access before use. Catalogue presence is not a successful connection test. "+
    "Use mcp_find_tool and mcp_call with the offered slug. For login_required or grant_required direct the owner to the matching connection in the dashboard. Never ask for tokens in chat. Unlisted servers need a trusted source. Use skill_install only for separate packages with an explicit one-time approval.";
}

export function installation(input:Record<string,unknown>) {
  const {source,packages,skillId,version} = input;
  if (typeof skillId!=="number" || skillId<=0 || !Number.isSafeInteger(skillId) || typeof version!=="number" || version<=0 || !Number.isSafeInteger(version) ||
      !["pip","apt","npm"].includes(String(source)) || typeof source!=="string" ||
      !Array.isArray(packages) || packages.length<1 || packages.length>15 ||
      Object.keys(input).some(k=>!["source","packages","skillId","version"].includes(k))) return;
  const names:string[] = [];
  for (const pkg of packages) {
    if (typeof pkg!=="string" || !requirement(source+":"+pkg) || names.includes(pkg)) return;
    names.push(pkg);
  }
  const args=names.map(shQuote).join(" ");
  const command = source==="pip" ? "python3 -I -m pip install --isolated --no-input --only-binary :all: -- "+args :
    source==="npm" ? "npm install --global --ignore-scripts --no-audit --no-fund -- "+args :
    "export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y --no-install-recommends -- "+args;
  return {command,keys:names.map(name=>source+":"+name)};
}

export async function setupSkill(input:Record<string,unknown>,conversation:number,signal?:AbortSignal) {
  const plan=installation(input);
  if (!plan || !privateKnowledgeAllowed() || executionBackend()!=="docker" || !Number.isSafeInteger(conversation) || conversation<=0)
    throw Error("Skill setup requires an isolated, reusable Docker sandbox and valid packages.");
  const {rows:[skill]}=await pool.query<Skill>(
    "SELECT * FROM lukas_skills WHERE id=$1 AND version=$2 AND (status='aktiv' OR (status='probe' AND herkunft <> 'destilliert'))",
    [input.skillId,input.version]);
  if (!skill || !released(skill)) throw Error("Skill revision unavailable.");
  signal?.throwIfAborted();
  if (emergencyStopActive() || executionBackend()!=="docker") throw Error("Setup stopped.");
  const result = await executeCommand(conversation,plan.command,180,signal);
  if (!result.endsWith("EXIT CODE: 0")) return JSON.stringify({ok:false,status:"failed",installed:false});
  signal?.throwIfAborted();
  const state = await computerStatus(conversation,plan.keys);
  const ok=state.packages?.length===plan.keys.length && (state.packages??[]).every(p=>p.state==="present");
  if (ok) await remember(skill,plan.keys);
  return JSON.stringify({ok,status:ok?"verified":"uncertain",packages:state.packages??[],scope:"conversation sandbox"});
}
