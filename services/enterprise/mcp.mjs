// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Routes are provisioned by the operator. Neither the model nor web forms can
// choose a URL, a tool name or an arbitrary JSON argument object.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const endpoints = JSON.parse(process.env.ENTERPRISE_MCP_SERVERS || "[]");
export const available = endpoints.map(({ name }) => name);
export async function searchMcp(config, query) {
  const entry = endpoints.find((x) => x.name === config.name);
  if (!entry) throw Error("MCP connection missing");
  const url = new URL(entry.url),
    arg = entry.argument || "query";
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !entry.tool ||
    !/^\w{1,40}$/.test(arg)
  )
    throw Error("Invalid endpoint");
  const client = new Client({ name: "lukas-enterprise", version: "1.0" });
  const signal = AbortSignal.timeout(12000);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: "Bearer " + config.key } },
    fetch: async (input, init) => {
      if (String(input) !== url.href) throw Error("Unexpected MCP endpoint");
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
    const page = await client.listTools({}, { signal });
    const def = page.tools.find((t) => t.name === entry.tool);
    if (
      def?.annotations?.readOnlyHint !== true ||
      def.inputSchema?.properties?.[arg]?.type !== "string" ||
      (def.inputSchema.required || []).some((k) => k !== arg)
    )
      throw Error("Approved read-only tool unavailable");
    if (query === undefined) return true;
    const result = await client.callTool(
      { name: entry.tool, arguments: { [arg]: query } },
      undefined,
      { signal },
    );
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
