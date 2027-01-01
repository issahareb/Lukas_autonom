// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type Remote, toolId, unchanged } from "@workspace/lukas-core/agent/skill-mcp";
import { safeFetch } from "./network-guard";

export type Advertised = {name:string;description?:string;inputSchema:unknown;readOnly?:boolean};
export class LoginNeeded extends Error {}

// Anonymous discovery. No account data, cookies, OAuth discovery or model-generated
// addresses. Each connection is scoped to one request and closed even on failure.
export async function anonymousMcp<T>(recipe:Remote, parent:AbortSignal, permitted:()=>Promise<boolean>,
    work:(tools:Advertised[],client:Client,signal:AbortSignal)=>Promise<T>):Promise<T> {
  const signal=AbortSignal.any([parent,AbortSignal.timeout(10_000)]);
  let bytes=0, login=false;
  const guarded=async (target:string|URL,init?:RequestInit) => {
    signal.throwIfAborted();
    if (new URL(target).href!==recipe.url || !unchanged(recipe) || !await permitted()) throw Error("MCP access changed");
    const headers=new Headers(init?.headers);
    signal.throwIfAborted();
    if (!unchanged(recipe)) throw Error("MCP access changed");
    if (headers.has("authorization") || headers.has("cookie")) throw Error("Credentials not accepted");
    const response=await safeFetch(recipe.url,{...init,headers,publicOnly:true,maxWeiterleitungen:0,
      signal:init?.signal ? AbortSignal.any([signal,init.signal]) : signal});
    if (response.status===401 || response.status===403) {
      login=true;
      await response.body?.cancel();
      throw new LoginNeeded();
    }
    if (!response.body) return response;
    const body=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
      transform(chunk,stream) {
        bytes+=chunk.byteLength;
        if (bytes>512*1024) throw Error("MCP response too large");
        stream.enqueue(chunk);
      }
    }));
    return new Response(body,{status:response.status,headers:response.headers});
  };
  const client=new Client({name:"lukas",version:"1.0.0"});
  const transport=new StreamableHTTPClientTransport(new URL(recipe.url),{fetch:guarded});
  try {
    await client.connect(transport,{signal,timeout:8000});
    const result:Advertised[]=[],seen=new Set<string>();
    let cursor:string|undefined;
    for (let page=0;page<8;page++) {
      const current=await client.listTools(cursor ? {cursor}:undefined,{signal,timeout:5000});
      for (const t of current.tools) {
        if (seen.has(t.name) || seen.size>=256) throw Error("Ambiguous MCP catalog");
        seen.add(t.name);
        if (!toolId(t.name)) continue;
        result.push({name:t.name,inputSchema:t.inputSchema,...(t.description===undefined?{}:{description:t.description}),
          ...(typeof t.annotations?.readOnlyHint==="boolean"?{readOnly:t.annotations.readOnlyHint}:{})});
      }
      if (current.nextCursor===undefined) return await work(result,client,signal);
      cursor=current.nextCursor;
      if (!cursor || cursor.length>2048) break;
    }
    throw Error("Incomplete MCP catalog");
  } catch (e) {
    if (login) throw new LoginNeeded();
    throw e;
  } finally {
    if (transport.sessionId && !signal.aborted) await transport.terminateSession().catch(()=>{});
    await client.close().catch(()=>{});
  }
}
