// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import {toolArguments} from "@workspace/lukas-core/agent/strict-json";
import {withDelegationHolds} from "@workspace/lukas-core/verbrauch/delegation-budget";
import {runToolBatch} from "./tool-batch";

type Call = { name:string; arguments:string };
type Options = { signal?:AbortSignal; stopped?:()=>boolean; concurrency?:number };
type Profiles = Record<string,{tools:string[]}>;
const audited = new Set(["query_memory","fetch_url","web_search","browse_page","github_read_path","github_search_code","get_trading_stats"]);

export function safeReader(profile?: {tools: string[]}) {
  return !!profile && Array.isArray(profile.tools) && profile.tools.every(t=>audited.has(t));
}

function delegate(call:Call) {
  if(call.name==="ask_subagent")return true;
  return call.name==="mcp_call" && toolArguments(call.arguments)?.tool==="ask_subagent";
}

/** Only trusted, built-in profiles with an entirely audited tool list can
 * overlap. Database-defined helpers, nested discovery and shell-capable roles
 * remain barriers even if they call themselves reviewers. */
export async function runTeamBatch<C extends Call,R>(calls:C[],execute:(c:C)=>Promise<R>,opts:Options={}):Promise<R[]>{
  if(process.env.LUKAS_SUBAGENT_RESERVE_MICROUSD===undefined || !calls.some(delegate))
    return runToolBatch(calls,execute,opts);
  opts.signal?.throwIfAborted();
  const {SUBAGENTS}=await import("./subagents");
  return budgetedBatch(calls,execute,opts,SUBAGENTS);
}

export async function budgetedBatch<C extends Call,R>(calls:C[],execute:(c:C)=>Promise<R>,opts:Options,profiles:Profiles):Promise<R[]>{
  const members=calls.filter(delegate);
  if(!members.length)return runToolBatch(calls,execute,opts);
  const indices=new Map(members.map((c,i)=>[c,i]));
  if(indices.size!==members.length)throw Error("Duplicate delegation object");
  const budgetedReader=(c:C)=>{
    if(c.name!=="ask_subagent")return false;
    const id=toolArguments(c.arguments)?.agent;
    return typeof id==="string" && Object.hasOwn(profiles,id) && safeReader(profiles[id]);
  };
  return withDelegationHolds(members.length,within=>runToolBatch(calls,c=>{
    const i=indices.get(c);
    return i===undefined?execute(c):within(i,()=>execute(c));
  },{...opts,budgetedReader}));
}
