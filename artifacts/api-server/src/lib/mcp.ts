// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { attest } from "./execution";
import { libMcpMessages as localizedCopy } from "../locales/de";
import { evidenceVersion, revokeWorkspaceEvidence } from "./workspace-evidence";
import { checkWorkspaceReceipt, mcpOutput } from "./mcp-images";
import { workspaceFetch, workspaceWaitMs } from "./workspace-transport";
import { sealRegistry, openRegistry } from "../plugins/registry";
import { providerSettings } from "../plugins/provider-settings";
import { pluginAppFor, type PluginApp } from "@workspace/lukas-core/plugin-apps";
import { safeFetch } from "./network-guard";
import crypto from "node:crypto";
import { db, pool } from "@workspace/db";
import { mcpServers, type McpServer, type McpToolSpec } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { emergencyStopTable } from "@workspace/db";
import {
  allowedTools, MAX_CATALOG, mcpNetworkMode, permittedEndpoint, reviewTool, rotateGrant,
  validCatalog, type ConnectorReview,
} from "./mcp-contract";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { auth, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationFull,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { logger } from "./logger";
import { purchaseContract } from "@workspace/lukas-core/agent/order-proof";
import { reserveDirectAttempt, SpendingDenied } from "@workspace/lukas-core/usage/direct-spend";
import { emergencyStopActive } from "./emergency-stop-state";
import type { OrderChannel } from "./order-resolution";

/*
 * Connecting to external MCP servers. An MCP server teaches Lukas tools that we didn't build
 * ourselves. Access is via OAuth 2.1 with PKCE, Discovery and Dynamic Client Registration — all of
 * which comes from the official SDK. This is the intention: writing an OAuth client by hand is
 * exactly the kind of task where you put in silent security gaps (missing state check, PKCE wired
 * incorrectly, redirect not validated). Our job here is just to tell the SDK where the state is: in
 * the database, not in the process memory. Railway restarts container when it wants — if the OAuth
 * state is in the memory, operators would have to re-log in after each restart.
 */

export const MCP_TOOL_PREFIX = "mcp__";

function publicBaseUrl(): string {
  const explicit = process.env.LUKAS_PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  // Railway provides the public domain itself.
  const railway = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railway) return `https://${railway}`;
  return `http://localhost:${process.env.PORT ?? 5000}`;
}

export function callbackUrl(): string {
  return `${publicBaseUrl()}/api/lukas/mcp/callback`;
}

/** Turning a name into a stable slug usable in the tool name. */
export function slugify(name: string): string {
  // Collapse separators before trimming. At most one underscore can occur
  // at either boundary, even if the 24-character cutoff lands on one.
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_/, "")
    .slice(0, 24)
    .replace(/_$/, "");
  return base || "server";
}

/*
 * The OAuth state of a server line, as the SDK needs it, each method writes or reads exactly one
 * column, none of which is in memory: between "Start login" and "Callback comes back", the container
 * may have been restarted.
 */
class DbOAuthProvider implements OAuthClientProvider {
  constructor(
    private readonly serverId: number,
    private readonly serverName: string,
    private readonly registryOrigin?: string,
    private readonly app?: PluginApp,
  ) {}

  get redirectUrl(): string {
    return callbackUrl();
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: `Lukas — ${this.serverName}`,
      redirect_uris: [callbackUrl()],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: this.app?.publicClient ? "none" : "client_secret_post",
    };
  }

  private async row(): Promise<McpServer> {
    const [row] = await db.select().from(mcpServers).where(eq(mcpServers.id, this.serverId));
    if (!row) throw new Error(localizedCopy.rowDbOauthMcpServerNoLongerExists(`${this.serverId}`));
    return row;
  }

  private async patch(values: Partial<typeof mcpServers.$inferInsert>): Promise<void> {
    await db
      .update(mcpServers)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(mcpServers.id, this.serverId));
  }

  async clientInformation(): Promise<OAuthClientInformationFull | undefined> {
    if (this.app?.scopes) {
      // Google has no automatic registration. The operator's own app from the plugin setup signs in.
      const google = (await providerSettings(pool)).config.google;
      if (!google) throw new GoogleAppMissing();
      return { client_id: google.clientId, client_secret: google.clientSecret, redirect_uris: [callbackUrl()] };
    }
    const row = await this.row();
    if(this.registryOrigin && row.clientInfo)
      return openRegistry<OAuthClientInformationFull>(row.id,this.registryOrigin,"clientInfo",row.clientInfo.sealed);
    return (row.clientInfo as OAuthClientInformationFull | null) ?? undefined;
  }

  async saveClientInformation(info: OAuthClientInformationFull): Promise<void> {
    await this.patch({ clientInfo: this.registryOrigin ? {sealed:sealRegistry(this.serverId,this.registryOrigin,"clientInfo",info)} : info as unknown as Record<string, unknown> });
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    const row = await this.row();
    if(this.registryOrigin && row.tokens)
      return openRegistry<OAuthTokens>(row.id,this.registryOrigin,"tokens",row.tokens.sealed);
    return (row.tokens as OAuthTokens | null) ?? undefined;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.patch({
      tokens: this.registryOrigin ? {sealed:sealRegistry(this.serverId,this.registryOrigin,"tokens",tokens)} : tokens as unknown as Record<string, unknown>,
      status: "connected",
      lastError: null,
      // Consumed: neither Verifier nor state are allowed to survive a second run.
      codeVerifier: null,
      oauthState: null,
    });
  }

  async saveCodeVerifier(verifier: string): Promise<void> {
    await this.patch({ codeVerifier: this.registryOrigin ? sealRegistry(this.serverId,this.registryOrigin,"verifier",verifier) : verifier });
  }

  async codeVerifier(): Promise<string> {
    const row = await this.row();
    if (!row.codeVerifier) {
      throw new Error(
        localizedCopy.codeVerifierDbNoPkceVerifierStoredLogin,
      );
    }
    if(this.registryOrigin) return openRegistry<string>(row.id,this.registryOrigin,"verifier",row.codeVerifier);
    return row.codeVerifier;
  }

  async state(): Promise<string> {
    /*
     * The callback comes back as a browser redirect and therefore cannot carry a bearer token, and
     * this random value IS proof that the backline belongs to a login process that we started
     * ourselves — and it binds it to that very same server line.
     */
    const value = crypto.randomBytes(32).toString("base64url");
    await this.patch({ oauthState: value, status: "awaiting_auth" });
    return value;
  }

  /*
   * The SDK calls this when the user has to log in, and we can't redirect anything — we're the
   * server, not the browser — so we'll remember the URL and throw it up so that the route can give
   * it to the dashboard.
   */
  redirectToAuthorization(authorizationUrl: URL): void {
    if (this.registryOrigin && (authorizationUrl.origin!==this.registryOrigin ||
        authorizationUrl.username || authorizationUrl.password)) throw Error("Unexpected OAuth destination");
    if (this.app?.scopes) {
      if (authorizationUrl.origin !== "https://accounts.google.com") throw Error("Unexpected OAuth destination");
      // The server advertises every scope it knows, deleting included. Ask for the listed ones only,
      // and for a refresh token, which Google issues with a fresh consent.
      authorizationUrl.searchParams.set("scope", this.app.scopes.join(" "));
      authorizationUrl.searchParams.set("access_type", "offline");
      authorizationUrl.searchParams.set("prompt", "consent");
    }
    throw new AuthorizationRequired(authorizationUrl.toString(),!!this.registryOrigin);
  }
}

/** The operator's Google app is not registered here yet. The plugin page offers the setup. */
export class GoogleAppMissing extends Error {
  constructor() { super("google_app_missing"); this.name = "GoogleAppMissing"; }
}

/** Signaled: Operator must log in, here is the URL for it. */
export class AuthorizationRequired extends Error {
  constructor(readonly authorizationUrl: string,readonly fromRegistry=false) {
    super("Anmeldung erforderlich");
    this.name = "AuthorizationRequired";
  }
}

async function getRow(id: number): Promise<McpServer> {
  const [row] = await db.select().from(mcpServers).where(eq(mcpServers.id, id));
  if (!row) throw new Error(localizedCopy.getRowMcpServerDoesNotExist(`${id}`));
  return row;
}

async function verifyRegistration(
  serverId: number, name: string, expected?: ConnectorReview,
): Promise<{row:McpServer; review:ConnectorReview}> {
  if (emergencyStopActive()) throw Error("Emergency stop active");
  // Check the same snapshot for conflicting registrations, operator changes
  // and a stop committed by another worker. Recheck at the HTTP boundary.
  const slug = db.select({slug:mcpServers.slug}).from(mcpServers).where(eq(mcpServers.id,serverId));
  const rows = await db.select({row:mcpServers,stopped:emergencyStopTable.aktiv})
    .from(mcpServers).leftJoin(emergencyStopTable,eq(emergencyStopTable.id,1))
    .where(inArray(mcpServers.slug,slug)).limit(2);
  if (rows.length!==1 || rows[0].row.id!==serverId || rows[0].stopped || emergencyStopActive())
    throw Error("MCP registration unavailable");
  const row=rows[0].row;
  const review=reviewTool(row,name);
  if (expected && expected.scope!==review.scope) throw Error("MCP permissions changed during this action");
  return {row,review};
}

/*
 * First, streamable HTTP (the current transport), if a failure SSE (the older one) is not reliable
 * anywhere, so try instead of guessing and leave the user with a meaningless error message.
 */
async function connect(row: McpServer, authorizationCode?: string, review?: ConnectorReview, signal?: AbortSignal): Promise<Client> {
  signal?.throwIfAborted();
  if (!permittedEndpoint(row.slug, row.url)) throw Error("MCP destination unavailable");
  const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
  const mode = mcpNetworkMode();
  const restricted = isolated || mode !== "standard";
  if (restricted && authorizationCode) throw Error("OAuth unavailable for restricted MCP");
  const url = new URL(row.url);
  const registry = row.slug.startsWith("registry-");
  const app = registry ? undefined : pluginAppFor(row.url);
  const provider = restricted ? undefined : new DbOAuthProvider(row.id,row.name,registry ? url.origin : undefined,app);
  const bridge = isolated ? workspaceFetch(url, signal) : undefined;
  const attempt = async (kind: "http" | "sse") => {
    const client = new Client({ name: "lukas", version: "1.0.0" });
    const checkedFetch = async (target: URL | string, init?: RequestInit) => {
      const endpoint = new URL(target);
      // The SDK handles OAuth discovery on distinct HTTPS origins. Never
      // carry a tool request to an OAuth or redirect destination.
      const rpc = typeof init?.body === "string" && init.body.startsWith("{")
        ? JSON.parse(init.body) : null;
      if (mode !== mcpNetworkMode() || !permittedEndpoint(row.slug, row.url))
        throw Error("MCP access changed");
      if (restricted || rpc?.jsonrpc === "2.0") {
        if (endpoint.origin !== url.origin || (kind === "http" && endpoint.href !== url.href))
          throw Error("Unexpected MCP transport destination");
      } else if (endpoint.origin !== url.origin && endpoint.protocol !== "https:") {
        throw Error("Insecure MCP authorization destination");
      }
      if (review && rpc?.jsonrpc === "2.0") {
        if (rpc.method === "tools/call" && rpc.params?.name !== review.tool)
          throw Error("Unexpected MCP operation");
        await verifyRegistration(row.id, review.tool, review);
      }
      signal?.throwIfAborted();
      if (bridge) return bridge(target, init);
      if(registry){
        if(endpoint.protocol!=="https:" || endpoint.origin!==url.origin || endpoint.username || endpoint.password)
          throw Error("Unexpected registry connection destination");
        return safeFetch(endpoint.href,{...init,publicOnly:true,maxWeiterleitungen:0,redirect:"error"});
      }
      return fetch(target, {...init, redirect:"error"});
    };
    const options={authProvider:provider,fetch:checkedFetch};
    const transport =
      kind === "http"
        ? new StreamableHTTPClientTransport(url, options)
        : new SSEClientTransport(url, options);
    try {
      if (authorizationCode) await transport.finishAuth(authorizationCode);
      // Google lists its tools without a sign-in, so nothing would ever ask for one.
      else if (provider && app?.scopes && !row.tokens)
        await auth(provider,{serverUrl:url,scope:app.scopes.join(" "),fetchFn:checkedFetch});
      await client.connect(transport, { signal, timeout: 15000 });
      return client;
    } catch (err) { await client.close().catch(() => {}); throw err; }
  };

  try {
    return await attempt("http");
  } catch (err) {
    // Registration is necessary: do not misinterpret as a transport problem, but give it unchanged
    // upwards.
    if (restricted || signal?.aborted || err instanceof AuthorizationRequired || err instanceof UnauthorizedError) throw err;
    // Only a transport mismatch warrants legacy SSE. Authentication, rate
    // limits and timeouts do not become valid requests on another transport.
    if (!/\b40[45]\b/.test(String(err))) throw err;
    logger.info({ err, server: row.name }, "Streamable HTTP not supported — try SSE");
    try { return await attempt("sse"); }
    catch (legacy) {
      if (legacy instanceof AuthorizationRequired || legacy instanceof UnauthorizedError) throw legacy;
      throw new Error(localizedCopy.connectMcpConnectionFailedHttpSse(`${row.name}`, `${String(err)}`, `${String(legacy)}`));
    }
  }
}

/**
 * Connects and reads the tool list. If a login is required, AuthorizationRequired flies with the URL
 * to which Operator must be sent.
 */
export async function connectAndListTools(id: number, authorizationCode?: string): Promise<McpToolSpec[]> {
  const row = await getRow(id);
  const client = await connect(row, authorizationCode);
  try {
    const tools: McpToolSpec[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const result = await client.listTools(cursor === undefined ? undefined : { cursor });
      for (const t of result.tools) {
        const hint = t.annotations?.readOnlyHint;
        tools.push({name:t.name, ...(t.description === undefined ? {} : {description:t.description}), inputSchema:t.inputSchema,
          ...(typeof hint === "boolean" ? {readOnly:hint} : {})});
        if (tools.length > MAX_CATALOG) throw Error("MCP catalog exceeds the size limit");
      }
      cursor = result.nextCursor;
      if (cursor === undefined) break;
      if (!cursor || seen.has(cursor) || seen.size >= 99) throw Error("Invalid MCP catalog pagination");
      seen.add(cursor);
    } while (true);
    if (!validCatalog(tools)) throw Error("Invalid or ambiguous MCP tool registration");
    // Where a vendor marks its tools at all, a missing mark means "not marked as reading".
    if (tools.some(tool => tool.readOnly !== undefined)) for (const tool of tools) tool.readOnly = tool.readOnly === true;
    await db.transaction(async tx => {
      const [current] = await tx.select().from(mcpServers).where(eq(mcpServers.id,id)).for("update");
      if (!current || current.url !== row.url || current.slug !== row.slug)
        throw Error("MCP destination changed during discovery");
      // Pin the OLD catalog before refreshing it. A newly advertised tool or
      // changed schema needs a new, explicit grant, even after reauthorization.
      const firstWorkspace = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" &&
        current.accessContract === null && current.tools.length === 0 && !current.toolsUpdatedAt;
      const accessContract = firstWorkspace
        ? rotateGrant({...current,tools})
        : rotateGrant(current);
      await tx.update(mcpServers).set({
        tools, accessContract,
        toolsUpdatedAt: new Date(), status: "connected",
        lastError: null, updatedAt: new Date(),
      }).where(eq(mcpServers.id, id));
    });
    logger.info({ server: row.name, count: tools.length }, "MCP tools read");
    return tools;
  } finally {
    await client.close().catch(() => {});
  }
}

/*
 * MCP servers can structure their arguments as they wish. Higgsfields generate_image/generate_video
 * expects the actual generation values under an object field "params". The studio had previously
 * sent them flat, although the stored inputschema describes the container — which resulted in -32602
 * "Invalid input at params." If the specific tool schema has an object field "params" at the root
 * and the delivered arguments are not already packaged in this way, the payload is nested to match
 * the schema.
 */
function adaptArgsToToolSchema(
  row: McpServer,
  toolName: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const tool = row.tools.find((t) => t.name === toolName);
  const schema = tool?.inputSchema as Record<string, unknown> | undefined;
  const properties = schema?.properties as Record<string, unknown> | undefined;
  if (!properties || !("params" in properties) || "params" in args) return args;

  const required = Array.isArray(schema?.required)
    ? (schema.required as unknown[]).filter((x): x is string => typeof x === "string")
    : [];

  // An optional params alongside other real root fields is not a signal to blindly pack everything.
  const rootKeys = Object.keys(properties).filter((key) => key !== "params");
  if (!required.includes("params") && rootKeys.length > 0) return args;

  logger.info({ server: row.name, tool: toolName }, "MCP arguments nested under params");
  return { params: args };
}

export async function callMcpTool(
  serverId: number,
  toolName: string,
  args: Record<string, unknown>,
  conversationId?: number,
  expected?: ConnectorReview,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  const {row,review} = await verifyRegistration(serverId,toolName,expected);
  const contract=purchaseContract(process.env.LUKAS_PURCHASE_ADAPTER);
  if (contract?.server===row.slug && (toolName===contract.tool || toolName===contract.statusTool))
    throw Error("Use the bound order channel for this operation.");

  const adaptedArgs = adaptArgsToToolSchema(row, toolName, args);
  if (/^generate_(?:image|video)$/i.test(toolName)) {
    // Both Studio and delegated calls pass this boundary. Reserve only once,
    // before OAuth or connecting. Never accept two competing rate selectors.
    const payload = adaptedArgs.params ?? adaptedArgs;
    if (payload !== adaptedArgs && Object.hasOwn(adaptedArgs, "model")) throw new SpendingDenied();
    const model = payload && typeof payload === "object" && "model" in payload ? payload.model : undefined;
    await reserveDirectAttempt("higgsfield", typeof model === "string" ? model : "", 1, "studio");
  }
  const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
  const timeout = isolated ? workspaceWaitMs(toolName, adaptedArgs.timeout) : undefined;
  const client = await connect(row, undefined, review, signal);
  try {
    signal?.throwIfAborted();
    const path = row.slug === "workspace" && typeof adaptedArgs.path === "string" ? adaptedArgs.path : undefined;
    if (path && toolName === "write_file") revokeWorkspaceEvidence(path);
    const version = evidenceVersion();
    const result = await client.callTool({ name: toolName, arguments: adaptedArgs }, undefined, {timeout,signal})
      .catch(()=>{throw Object.assign(Error("Unconfirmed MCP invocation"),{name:"UnconfirmedAction"});});
    if(result.isError && !isolated)throw Object.assign(Error("MCP outcome requires review"),{name:"UnconfirmedAction"});
    attest("connector_returned",undefined,[review.scope,toolName,adaptedArgs,result.content]);
    signal?.throwIfAborted();

    if (isolated && !result.isError)
      checkWorkspaceReceipt(toolName, adaptedArgs, result.content, row.url, conversationId);
    return mcpOutput({ content: result.content, isError: result.isError }, row.url, toolName, conversationId, path, adaptedArgs.offset, version);
  } finally {
    await client.close().catch(() => {});
  }
}

// Only the two operator-pinned operations are supported. No schema adaptation,
// free text, model-provided URLs, unselected tools or silent transport retries.
export const orderChannel:OrderChannel = async (contract,name,args,signal,connectorScope) => {
  const current=purchaseContract(process.env.LUKAS_PURCHASE_ADAPTER);
  if (JSON.stringify(current)!==JSON.stringify(contract) || (name!==contract.tool && name!==contract.statusTool) ||
      emergencyStopActive()) throw Error("Order channel unavailable");
  signal.throwIfAborted();
  const [row,...others]=(await activeServers()).filter(server=>server.slug===contract.server);
  const valid=(server:McpServer)=> server.enabled && server.status==="connected" && server.url===contract.url &&
    server.slug===contract.server && [contract.tool,contract.statusTool].every(tool=>
      server.selectedTools.includes(tool) && server.tools.some(t=>t.name===tool));
  if (!row || others.length || !valid(row)) throw Error("Order tools unavailable");
  const {review} = await verifyRegistration(row.id, name);
  if (name===contract.tool && (!connectorScope || connectorScope!==review.scope))
    throw Error("Order permission has changed");
  // Disable discovery, redirects, authorization retries and legacy fallback
  // for purchases. Pin the already provisioned credential for this request.
  const token=row.tokens?.access_token;
  if(typeof token!=="string" || !token.trim()) throw Error("Order credential unavailable");
  const client=new Client({name:"lukas",version:"1.0.0"});
  const transport=new StreamableHTTPClientTransport(new URL(contract.url),{
    fetch: async (target,init) => {
      signal.throwIfAborted();
      if (String(target)!==contract.url || emergencyStopActive()) throw Error("Order endpoint changed");
      const {row:fresh}=await verifyRegistration(row.id,name,review);
      if (!valid({...fresh,tools:allowedTools(fresh)}) || fresh.tokens?.access_token!==token ||
          JSON.stringify(purchaseContract(process.env.LUKAS_PURCHASE_ADAPTER))!==JSON.stringify(contract))
        throw Error("Order channel changed");
      signal.throwIfAborted();
      const headers=new Headers(init?.headers);
      headers.set("authorization","Bearer "+token);
      return fetch(target,{...init,headers,redirect:"error",
        signal:init?.signal?AbortSignal.any([signal,init.signal]):signal});
    },
  });
  try {
    await client.connect(transport,{signal,timeout:10_000});
    signal.throwIfAborted();
    const reply=await client.callTool({name,arguments:args},undefined,{signal,timeout:10_000});
    return reply.isError ? null : reply.structuredContent;
  } finally { await client.close().catch(()=>{}); }
};

/** All servers whose tools Lukas is allowed to use right now. */
export async function activeServers(): Promise<McpServer[]> {
  const rows = await db.select().from(mcpServers);
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.slug)) ambiguous.add(row.slug);
    seen.add(row.slug);
  }
  return rows.filter(r => r.status === "connected" && r.enabled && !ambiguous.has(r.slug) &&
    ["R1","R2","R3"].includes(r.riskTier) && permittedEndpoint(r.slug,r.url))
    .map(r => ({...r, tools: allowedTools(r)}))
    .filter(r => r.tools.length > 0);
}

/*
 * From an MCP text response, pull the finished media file. That was exactly the gap: generate_image
 * does NOT provide a finished URL, but an order number at Higgsfield. My first toss was just looking
 * for a URL, finding none, setting the job to processing — and because MCP contracts are
 * deliberately no longer being bumped against the REST API, NOBODY has re-entered them.
 */
export function extractMediaUrl(text: string): string | null {
  return (
    text.match(/https?:\/\/[^\s"'<>)\\]+\.(?:png|jpe?g|webp|gif|mp4|webm|mov)(?:\?[^\s"'<>)\\]*)?/i)?.[0] ??
    null
  );
}

/*
 * Get a job/generation number from the response so you can ask later. MCP servers respond in prose
 * or JSON, so try multiple patterns instead of guessing one.
 */
export function extractJobId(text: string): string | null {
  const uuid = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) return uuid[0];
  const keyed = text.match(/"(?:job_?id|generation_?id|id)"\s*:\s*"([^"]{6,})"/i);
  if (keyed) return keyed[1];
  return null;
}

/*
 * Higgsfield offers jobs_wait, show_generation_by_ids and job_display. We only know which tools a
 * server really has at runtime — so we try them out in turn instead of hardwiring one. IMPORTANT
 * here are the argument names. My first throw guessed it (ids/job_id/job_IDs) and was wrong with all
 * three: the real schemes require jobs:[{index,job_id}] or id. So every demand went into a schema
 * error, logged just as a warning, and the job was still on "processing" until it was deemed to have
 * failed after 20 minutes, and that's exactly how the two FAILED entries were made in the studio.
 */
export async function pollMcpJob(row: McpServer, jobId: string): Promise<string | null> {
  const serverId = row.id;
  const jobs = [{ index: 0, job_id: jobId }];
  const candidates: Array<{ tool: string; args: Record<string, unknown> }> = [
    // jobs_wait actively waits for a short time and delivers result URLs – the cheapest way.
    { tool: "jobs_wait", args: { jobs, timeout_seconds: 10 } },
    { tool: "show_generation_by_ids", args: { jobs } },
    { tool: "job_display", args: { id: jobId } },
  ];

  for (const k of candidates) {
    if (!row.tools.some((t) => t.name === k.tool)) continue;
    try {
      const text = await callMcpTool(serverId, k.tool, k.args, undefined, reviewTool(row, k.tool));
      const url = extractMediaUrl(text);
      if (url) return url;
    } catch (err) {
      logger.warn({ err, tool: k.tool, jobId }, "MCP demand failed");
    }
  }
  return null;
}

/*
 * Get an image from the network to the MCP server. Higgsfield does NOT take reference images as a
 * URL — the scheme expressly states that in medias[.value, a media_id belongs and not an https://
 * address. The studio has so far sent the URL flat as image_url; the field is not there, it was
 * silently ignored. The right way is two-stage: media_import_url provides a media_id, which is then
 * given as a reference.
 */
export async function importMediaUrl(row: McpServer, url: string): Promise<string | null> {
  const serverId = row.id;
  if (!row.tools.some((t) => t.name === "media_import_url")) return null;
  try {
    const text = await callMcpTool(serverId, "media_import_url", { url }, undefined, reviewTool(row, "media_import_url"));
    const uuid = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    return uuid ? uuid[0] : null;
  } catch (err) {
    logger.warn({}, "Reference image could not be imported");
    return null;
  }
}

/*
 * Find a connected server that offers a specific tool, so that parts of the dashboard can also use
 * MCP that do not run through Lukas' toolbox — specifically, the studio. Higgsfield has been calling
 * this directly via REST API and its own key, although it was next to it a finished MCP connection
 * with OAuth. Two ways to the same provider, of which only one is maintained, is exactly the kind of
 * duplication that later runs apart. The first match wins; if there is no, the zero is delivered and
 * the caller decides whether he has a substitute path.
 */
export async function findServerWithTool(
  ...toolNames: string[]
): Promise<{ server: McpServer; tool: string } | null> {
  for (const server of await activeServers()) {
    if (!server.enabled) continue;
    for (const name of toolNames) {
      if (server.tools.some((t) => t.name === name)) return { server, tool: name };
    }
  }
  return null;
}
