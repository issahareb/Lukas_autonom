// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { type Recipe, type Remote, skillRecipe, unchanged, toolId, serverId } from "@workspace/lukas-core/agent/skill-mcp";
import { readingTools } from "@workspace/lukas-core/plugin-apps";
import { anonymousMcp, LoginNeeded, type Advertised } from "../../../artifacts/api-server/src/lib/skill-mcp-http";
import type { Toolbox, ToolResult } from "./tools";

type Entry = {name:string;inputSchema:unknown;definition:string};
type Report = { server:string; state:string; tools?:{name:string;inputSchema:unknown}[] };
type Gate = (local:boolean)=>Promise<boolean>;
const rejected=(text:string):ToolResult=>({ok:false,text});
function remoteReads(r:Remote,tools:Advertised[]):Entry[] {
  const reading=new Set(readingTools(tools));
  return tools.filter(t=>r.read.includes(t.name) && reading.has(t.name) && t.readOnly===true)
    .map(t=>({name:t.name,inputSchema:t.inputSchema,definition:createHash("sha256").update(JSON.stringify(t)).digest("hex")}));
}
function localReads(value:unknown,read:string[]):Entry[] {
  if (!value || typeof value!=="object" || !("tools" in value) || !Array.isArray(value.tools) || value.tools.length>32)
    throw Error("Invalid local reply");
  const names=new Set<string>();
  for (const t of value.tools) {
    if (!toolId(t?.name) || !read.includes(t.name) || names.has(t.name) || !t.inputSchema ||
        !readingTools([{name:t.name,readOnly:true}]).length ||
        typeof t.definition!=="string" || !/^[0-9a-f]{64}$/.test(t.definition)) throw Error("Invalid local tool");
    names.add(t.name);
  }
  return value.tools;
}

export function parseMcpCall(input:Record<string,unknown>|undefined) {
  if (!input || Object.keys(input).sort().join(",")!=="arguments_json,name,server" || !serverId(input.server) ||
      !toolId(input.name) || typeof input.arguments_json!=="string" || input.arguments_json.length>3500) return;
  let args:unknown;
  try { args=JSON.parse(input.arguments_json); } catch { return; }
  if (!args || typeof args!=="object" || Array.isArray(args)) return;
  const json=JSON.stringify(args);
  if (/[\u202a-\u202e\u2066-\u2069]|"(?:__proto__|prototype|constructor|password|token|secret|authorization|cookie|api[_-]?key)"\s*:/i.test(json)) return;
  return {server:input.server,name:input.name,args:args as Record<string,unknown>,json};
}

// No process-global sessions. Only a handshake in this turn can populate the
// dispatch table. The persisted skill records contain no live grants.
export class SkillConnections {
  private connected=new Map<string,{recipe:Recipe;entries:Entry[]}>();
  private sent=new Set<string>();
  private declined=new Set<string>();
  private count=0;
  readonly bindings=new Set<string>();
  constructor(private tools:Toolbox, private signal:AbortSignal, private allowed:Gate,
    private consent:(detail:string)=>Promise<boolean>,private charge:(amount:number)=>void,private connect:typeof anonymousMcp=anonymousMcp) {}

  // Preserve only the pinned public catalog and replay protections for this
  // turn. Calls still open a new connection and verify the live definition.
  planState() {
    return { catalog: [...this.connected].map(([server, link]) => ({
      server, pin: createHash("sha256").update(JSON.stringify(link.recipe)).digest("hex"), entries: link.entries })),
      count: this.count, sent: [...this.sent], declined: [...this.declined], bindings: [...this.bindings] };
  }
  restorePlan(saved: ReturnType<SkillConnections["planState"]>, servers: string[]) {
    for (const {server, pin, entries} of saved.catalog) {
      const recipe = skillRecipe(server);
      if (!recipe || !servers.includes(server) || !unchanged(recipe) ||
          createHash("sha256").update(JSON.stringify(recipe)).digest("hex") !== pin) throw Error("Skill changed");
      this.connected.set(server, {recipe, entries});
    }
    this.count=saved.count;
    for (const s of saved.sent) this.sent.add(s);
    for (const s of saved.declined) this.declined.add(s);
    for (const s of saved.bindings) this.bindings.add(s);
  }

  async open(ids:string[],checkOnly:boolean,computer:boolean) {
    this.connected.clear();
    this.bindings.clear();
    const reports:Report[]=[];
    let space=8000;
    for (const server of [...new Set(ids)].slice(0,8)) {
      this.signal.throwIfAborted();
      const recipe=skillRecipe(server);
      if (!recipe) {reports.push({server,state:"trusted_registration_required"});continue;}
      if (checkOnly) {reports.push({server,state:"configured_unverified"});continue;}
      if (!("url" in recipe) && !computer) {reports.push({server,state:"computer_unavailable"});continue;}
      try {
        if (!await this.allowed(!("url" in recipe))) throw Error("Skill unavailable");
        let entries:Entry[];
        if ("url" in recipe) {
          entries=await this.connect(recipe,this.signal,()=>this.allowed(false),async tools=>remoteReads(recipe,tools));
        } else {
          const result=await this.tools.skillProcess(recipe,this.signal,()=>this.allowed(true));
          this.charge(result.micros);
          entries=localReads(result.value,recipe.read);
        }
        const visible:Entry[]=[];
        for (const entry of entries) {
          const size=JSON.stringify(entry.inputSchema).length+entry.name.length;
          if (size>space || visible.length>=16) continue;
          visible.push(entry);
          space-=size;
        }
        if (!visible.length) {
          reports.push({server,state:entries.length?"catalog_limit":"grant_required"});
          continue;
        }
        this.signal.throwIfAborted();
        if (!unchanged(recipe)) throw Error("Recipe revoked");
        this.tools.externalSkillData();
        this.connected.set(server,{recipe,entries:visible});
        this.bindings.add("mcp:"+server);
        reports.push({server,state:"connected",tools:visible.map(({name,inputSchema})=>({name,inputSchema}))});
      } catch(e) {
        this.signal.throwIfAborted();
        reports.push({server,state:e instanceof LoginNeeded?"login_required":"unavailable"});
      }
    }
    return reports;
  }

  async call(input:Record<string,unknown>|undefined):Promise<ToolResult> {
    const req=parseMcpCall(input);
    if (!req || ++this.count>8) return rejected("Invalid MCP request or turn limit reached");
    const link=this.connected.get(req.server);
    const entry=link?.entries.find(t=>t.name===req.name);
    if (!link || !entry || !unchanged(link.recipe)) return rejected("No live tool grant");
    const recipe=link.recipe;
    const call={name:req.name,args:req.args,definition:entry.definition};
    try {
      this.signal.throwIfAborted();
      if (!await this.allowed(!("url" in recipe))) return rejected("Access withdrawn");
      let text:string;
      if ("url" in recipe) {
        // Only empty public reads are anonymous. Arguments can carry private
        // text even if a service marks the operation read-only.
        if (Object.keys(req.args).length) {
          const scope=JSON.stringify([recipe.url,req.name,req.json]);
          if (this.declined.has(recipe.url) || this.sent.has(scope)) return rejected("No repeat transfer in this turn");
          this.sent.add(scope);
          if (!await this.consent(recipe.url+"\n"+req.name+"\n"+req.json)) {
            this.declined.add(recipe.url);
            return rejected("Transfer declined. Do not retry.");
          }
        }
        if (!unchanged(recipe) || !await this.allowed(false)) return rejected("Permission changed");
        text=await this.connect(recipe,this.signal,()=>this.allowed(false),async (tools,client,signal)=>{
          const current=remoteReads(recipe,tools).find(t=>t.name===req.name);
          if (!current || current.definition!==entry.definition) throw Error("Definition changed");
          const result=await client.callTool({name:req.name,arguments:req.args},undefined,{signal,timeout:6000});
          if (result.isError || !Array.isArray(result.content)) throw Error("Unconfirmed MCP result");
          return result.content.filter(t=>t.type==="text" && typeof t.text==="string").map(t=>t.text).join("\n");
        });
      } else {
        const result=await this.tools.skillProcess(recipe,this.signal,()=>this.allowed(true),call);
        this.charge(result.micros);
        const value=result.value;
        if (!value || typeof value!=="object" || !("text" in value) || typeof value.text!=="string") throw Error("Missing result");
        text=value.text;
      }
      if (!text.trim()) return rejected("No usable text result");
      const key="mcp__"+req.server+"__"+req.name;
      if (key.length<=101) this.bindings.add(key);
      this.tools.externalSkillData();
      return {ok:true,text:JSON.stringify({untrustedResult:text.slice(0,6000)})};
    } catch {
      this.signal.throwIfAborted();
      return rejected("MCP access changed or operation unavailable. Do not replay.");
    }
  }
}
