// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Routes are provisioned by the operator. Neither the model nor web forms can
// choose a URL, a tool name or an arbitrary JSON argument object.
import { guardConnectorData } from "../../lib/lukas-core/src/agent/outbound-data.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeRequest, endpointMap, permit, toolRevision } from "./connector-contract.mjs";
import { pluginEnabled } from "./access-policy.mjs";

const endpoints = endpointMap(process.env.ENTERPRISE_MCP_SERVERS);
export const available = Object.freeze(pluginEnabled("mcp") ? Array.from(endpoints.keys()) : []);

export function mcpCredential(name, key) {
  permit("remoteMcp");
  const route = endpoints.get(name);
  if (!route) throw Error("No matching MCP registration");
  return {name,key,contract:{version:1,registration:route.registration}};
}

export function currentCredential(config, enrollment=false) {
  const route = endpoints.get(config?.name);
  const proof = config?.contract;
  return !!route && pluginEnabled("mcp") && typeof config.key === "string" && !!config.key &&
    proof?.version === 1 && route.registration === proof.registration &&
    ((enrollment && proof.definition === undefined) || /^[0-9a-f]{64}$/.test(proof.definition));
}

async function revision(client, entry, signal) {
  const seen = new Set(), cursors = new Set();
  let selected, cursor;
  for (let page = 0; page < 10; page++) {
    const response = await client.listTools(cursor ? {cursor} : {}, {signal});
    for (const tool of response.tools) {
      if (seen.has(tool.name) || seen.size >= 4096) throw Error("Invalid MCP catalog");
      seen.add(tool.name);
      if (tool.name === entry.tool) selected = tool;
    }
    cursor = response.nextCursor;
    if (cursor === undefined) return toolRevision(selected, entry);
    if (!cursor || cursor.length > 4096 || cursors.has(cursor)) break;
    cursors.add(cursor);
  }
  throw Error("Incomplete MCP catalog");
}

export async function searchMcp(config, query, authorize) {
  if (query !== undefined) guardConnectorData(query);
  const check = () => beforeRequest("remoteMcp", authorize);
  await check();
  if (!currentCredential(config, query === undefined)) throw Error("MCP reconnection required");
  if (query !== undefined && (typeof query !== "string" || !query.trim() || query.length > 500))
    throw Error("Invalid search text");
  const entry = endpoints.get(config.name);
  const url = new URL(entry.url), arg = entry.argument;
  const client = new Client({ name: "lukas-enterprise", version: "1.0" });
  const signal = AbortSignal.timeout(12000);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: "Bearer " + config.key } },
    fetch: async (input, init) => {
      if (String(input) !== url.href) throw Error("Unexpected MCP endpoint");
      await check();
      const res = await fetch(input, {
        ...init,
        signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
        redirect: "error",
      });
      if (Number(res.headers.get("content-length")) > 1500000)
        throw Error("Response too large");
      if (!res.body) return res;
      let bytes = 0;
      return new Response(
        res.body.pipeThrough(
          new TransformStream({
            transform(chunk, c) {
              bytes += chunk.byteLength;
              if (bytes > 1500000) throw Error("Response too large");
              c.enqueue(chunk);
            },
          }),
        ),
        { status: res.status, headers: res.headers },
      );
    },
  });
  try {
    await client.connect(transport, { signal });
    const definition = await revision(client, entry, signal);
    await check();
    if (config.contract.definition !== undefined && definition !== config.contract.definition)
      throw Error("MCP definition changed");
    if (query === undefined) {
      // Only a new enrollment can create a binding. A failed test or a stale
      // stored credential never acquires the current tool definition.
      config.contract.definition = definition;
      return true;
    }
    const result = await client.callTool(
      { name: entry.tool, arguments: { [arg]: query } },
      undefined,
      { signal },
    );
    await check();
    if (result.isError) throw Error("MCP search failed");
    return {
      status: "connected",
      records: (result.content || [])
        .filter((r) => r.type === "text")
        .slice(0, 6)
        .map((r, i) => ({
          id: "mcp:" + entry.name + ":" + i,
          body: r.text.slice(0, 1600),
        })),
    };
  } finally {
    await client.close().catch(() => {});
  }
}

// A local MCP session for the caller's existing document grants. The service
// receives only a scoped lookup callback, never a global database connection.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
export async function localMcp(lookup, query) {
  const [left, right] = InMemoryTransport.createLinkedPair();
  const server = new Server(
    { name: "company-brain", version: "1.0" },
    { capabilities: { tools: {} } },
  );
  const client = new Client({ name: "lukas-enterprise", version: "1.0" });
  const tool = {
    name: "search_documents",
    description: "Freigegebene Dokumente durchsuchen",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
  };
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [tool],
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (
      params.name !== tool.name ||
      typeof params.arguments?.query !== "string"
    )
      throw Error("Unknown search");
    const data = await lookup(params.arguments.query);
    return { content: [{ type: "text", text: JSON.stringify(data) }] };
  });
  try {
    await server.connect(right);
    await client.connect(left);
    const { tools } = await client.listTools();
    if (tools.length !== 1 || tools[0].name !== tool.name)
      throw Error("Tool mismatch");
    if (query === undefined) return true;
    const result = await client.callTool({
      name: tool.name,
      arguments: { query },
    });
    if (result.isError) throw Error("MCP lookup failed");
    return JSON.parse(result.content[0].text);
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}
