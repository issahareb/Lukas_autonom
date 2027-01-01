// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { db, mcpServers, emergencyStopTable, type McpServer } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { pluginApp, pluginAppFor, readingTools } from "@workspace/lukas-core/plugin-apps";
import { skillRecipe, unchanged } from "@workspace/lukas-core/agent/skill-mcp";
import { emergencyStopActive } from "./emergency-stop-state";
import { allowedTools, grantTools, permittedEndpoint, rotateGrant } from "./mcp-contract";
import { anonymousMcp, LoginNeeded, type Advertised } from "./skill-mcp-http";

function ready() {
  return privateKnowledgeAllowed() && !emergencyStopActive() &&
    process.env.LUKAS_ISOLATED_WORKSPACE!=="workspace";
}

function find(rows:McpServer[],id:string,url?:string) {
  return rows.filter(r=>r.slug===id || (url && r.url===url) || pluginAppFor(r.url)?.id===id);
}

// The registration lock is shared with the dashboard. Never hold it while
// waiting for a provider. A changed, revoked or deleted row wins every race.
async function ensure(id:string,inspect:boolean,signal:AbortSignal) {
  const recipe=skillRecipe(id);
  const remote=recipe && "url" in recipe ? recipe:undefined;
  // A local process recipe is specific to the Cloud computer. Personal
  // can still resolve an existing operator-managed connector of that name.
  const rows=await db.select().from(mcpServers);
  const candidates=find(rows,id,remote?.url);
  const row=candidates[0];
  if (candidates.length>1 || (row && rows.some(r=>r.slug===row.slug && r.id!==row.id))) return {state:"ambiguous"};
  if (row && (!row.enabled || !permittedEndpoint(row.slug,row.url))) return {state:"disabled"};
  if (row && remote && row.url!==remote.url && row.slug===id) return {state:"different_destination"};
  if (row?.status==="connected") return {state:allowedTools(row).length?"registered":"grant_required",slug:row.slug};
  if (inspect) return {state:row?"disconnected":"not_configured"};
  if (!remote || !permittedEndpoint(id,remote.url)) return {state:"trusted_registration_required"};
  if (row && (row.status==="awaiting_auth" || row.tokens || row.clientInfo || row.url!==remote.url))
    return {state:"login_required",slug:row.slug};
  const app=pluginApp(id);
  const permitted=async()=>{
    if (!ready() || signal.aborted || !unchanged(remote)) return false;
    const [stop]=await db.select().from(emergencyStopTable).where(eq(emergencyStopTable.id,1));
    return !stop?.aktiv;
  };
  if (!await permitted()) return {state:"stopped"};
  let catalog:Advertised[]|undefined;
  if (!app?.scopes) {
    try {
      catalog=await anonymousMcp(remote,signal,permitted,async tools=>tools);
    } catch (e) {
      if (!(e instanceof LoginNeeded)) throw e;
    }
  }
  if (!await permitted()) return {state:"stopped"};
  return db.transaction(async tx=>{
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('lukas:mcp-registration',0))`);
    const current=find(await tx.select().from(mcpServers).for("update"),id,remote.url);
    const [stop]=await tx.select().from(emergencyStopTable).where(eq(emergencyStopTable.id,1));
    if (stop?.aktiv || !ready() || signal.aborted || !unchanged(remote) || current.length!==candidates.length ||
        (row && (current[0]?.id!==row.id || !current[0]?.enabled || current[0].url!==row.url ||
        current[0].updatedAt?.getTime()!==row.updatedAt?.getTime() || current[0].tokens || current[0].clientInfo)))
      return {state:"changed"};
    // The registry prefix retains public-only network checks on later SDK calls.
    const slug=app?id:"registry-"+createHash("sha256").update(remote.url).digest("hex").slice(0,16);
    if (!current[0] && (await tx.select({id:mcpServers.id}).from(mcpServers).where(eq(mcpServers.slug,slug))).length)
      return {state:"ambiguous"};
    const saved=current[0] ?? (await tx.insert(mcpServers).values({
      slug,name:app?.name??id,url:remote.url,status:"new",riskTier:"R2",
    }).returning())[0];
    const next={...saved,tools:catalog??[]};
    // Only the operator's reviewed read set may seed a NEW registration.
    // Never broaden an old grant or convert an empty grant to a wildcard.
    const direct=readingTools(next.tools).filter(name=>remote.read.includes(name) && next.tools.some(t=>t.name===name && t.readOnly===true));
    const accessContract=row?rotateGrant(saved):grantTools(next,direct,direct);
    await tx.update(mcpServers).set({accessContract,updatedAt:new Date(),...(catalog?{
      tools:catalog,status:"connected",toolsUpdatedAt:new Date(),lastError:null
    }:{})}).where(eq(mcpServers.id,saved.id));
    const state=!catalog?"login_required":allowedTools({...next,accessContract}).length?"connected":"grant_required";
    return {state,slug:saved.slug};
  });
}

export async function connectSkillServers(ids:string[],inspect:boolean,signal?:AbortSignal) {
  const results:{server:string;state:string;slug?:string}[]=[];
  const limit=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(12_000)]);
  for (const id of ids) {
    if (limit.aborted || !ready()) {results.push({server:id,state:"stopped"});continue;}
    try { results.push({server:id,...await ensure(id,inspect,limit)}); }
    catch { results.push({server:id,state:"unavailable"}); }
  }
  return results;
}
