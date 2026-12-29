// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesMcpMessages as localizedCopy } from "../locales/de";
import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { db } from "@workspace/db";
import { mcpServers } from "@workspace/db";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  accessRevision, allowedTools, directTools, grantTools, MAX_CATALOG, permittedEndpoint, rotateGrant, TOOL_NAME,
} from "../lib/mcp-contract";
import {
  connectAndListTools,
  AuthorizationRequired,
  GoogleAppMissing,
  slugify,
  callbackUrl,
} from "../lib/mcp";
import { checkListing, registryEnabled } from "../plugins/registry";
import { pluginApp, pluginAppFor, readingTools } from "@workspace/lukas-core/plugin-apps";
import { logger } from "../lib/logger";

const router = Router();
const cookieName="__Host-lukas-registry";
const proof=(state:string)=>createHash("sha256").update(state).digest("base64url");
const escapeText=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");

function registrationId(input: unknown): number {
  if (typeof input !== "string" || !/^[1-9]\d{0,9}$/.test(input)) return NaN;
  const id = Number(input);
  return id <= 2_147_483_647 ? id : NaN;
}

/*
 * Tokens NEVER go to the browser. The dashboard needs status and tool list — access_token and
 * client_secret have lost nothing there, even behind the API authentication.
 */
const serialize = (r: typeof mcpServers.$inferSelect) => ({
  id: r.id,
  slug: r.slug,
  app: pluginAppFor(r.url)?.id ?? null,
  name: r.name,
  url: r.url,
  status: r.status,
  lastError: r.lastError,
  tools: r.tools.map((t) => ({ name: t.name, description: t.description })),
  readingTools: readingTools(r.tools),
  selectedTools: r.selectedTools,
  permittedTools: allowedTools(r).map(t => t.name),
  directTools: directTools(r),
  accessRevision: accessRevision(r),
  toolsUpdatedAt: r.toolsUpdatedAt?.toISOString() ?? null,
  riskTier: r.riskTier,
  enabled: r.enabled,
  authorized: Boolean(r.tokens),
  createdAt: r.createdAt.toISOString(),
});

router.get("/lukas/mcp", async (_req, res) => {
  try {
    const rows = await db.select().from(mcpServers).orderBy(desc(mcpServers.createdAt));
    res.json({ callbackUrl: callbackUrl(), servers: rows.map(serialize) });
  } catch (err) {
    logger.error({ err }, "MCP server load failed");
    res.status(500).json({ error: "Failed to load MCP servers" });
  }
});

const CreateBody = z.object({
  name: z.string().min(1).max(80),
  url: z.string().url().max(500),
});

router.post("/lukas/mcp", async (req, res) => {
  const fromRegistry=Object.hasOwn(req.body??{}, "registry");
  let listing:Awaited<ReturnType<typeof checkListing>>|undefined;
  if (fromRegistry) {
    try { listing=await checkListing(req.body.registry); }
    catch { return void res.status(409).json({error:localizedCopy.registryUnavailable}); }
  }
  const known = Object.hasOwn(req.body ?? {}, "app") ? pluginApp(req.body.app) : undefined;
  if (Object.hasOwn(req.body ?? {}, "app")) {
    // The address of a known service comes from the list, never from the browser.
    if (!known?.url || listing) return void res.status(400).json({ error: localizedCopy.invalidityEntry });
  }
  const parsed = CreateBody.extend({name:z.string().min(1).max(listing?200:80)}).safeParse(listing ?? (known ? { name: known.name, url: known.url } : req.body) ?? {});
  if (!parsed.success) {
    return void res.status(400).json({ error: localizedCopy.nameValidUrlAreRequired });
  }
  if (!permittedEndpoint(slugify(parsed.data.name), parsed.data.url)) {
    // The connection runs OAuth tokens. Without TLS, they are open.
    return void res.status(400).json({ error: localizedCopy.onlyHttpsAllowedExceptLocal });
  }

  let reused = false;
  try {
    const row = await db.transaction(async tx => {
      // Serialize registration to keep qualified tool names unambiguous.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('lukas:mcp-registration',0))`);
      if (known) {
        // One connection per known service, also when it was added by hand before.
        const saved = (await tx.select().from(mcpServers).orderBy(mcpServers.id)).find(server => pluginAppFor(server.url)?.id === known.id);
        if (saved) { reused = true; return saved; }
      }
      const existing = await tx.select({slug:mcpServers.slug,url:mcpServers.url}).from(mcpServers);
      if (listing && (!registryEnabled() || existing.some(s=>s.url===listing.url || s.slug===listing.slug))) return;
      const taken = new Set(existing.map(r => r.slug));
      const base = listing?.slug ?? slugify(parsed.data.name);
      let slug = base;
      for (let i = 2; taken.has(slug); i++) slug = `${base}_${i}`;
      if (!permittedEndpoint(slug,parsed.data.url)) return;
      const [created] = await tx.insert(mcpServers)
        .values({slug, name:parsed.data.name, url:parsed.data.url, status:"new"}).returning();
      if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") return created;
      const [pinned] = await tx.update(mcpServers).set({accessContract:grantTools(created,[])})
        .where(eq(mcpServers.id,created.id)).returning();
      return pinned;
    });
    if (!row) return void res.status(409).json({error:"MCP registration conflict"});
    res.status(reused ? 200 : 201).json(serialize(row));
  } catch (err) {
    logger.error({ err }, "Creating MCP Server Failed");
    res.status(500).json({ error: "Failed to create MCP server" });
  }
});

/*
 * Connect. Two possible outcomes: - The server does not need a login (or we already have a token):
 * Tools are read, ready. - Sign up required: we return the authorization URL, the dashboard sends
 * operator there.
 */
router.post("/lukas/mcp/:id/connect", async (req, res) => {
  const id = registrationId(req.params.id);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: localizedCopy.invalidId });

  try {
    const tools = await connectAndListTools(id);
    res.json({ status: "connected", tools: tools.length });
  } catch (err) {
    if (err instanceof AuthorizationRequired) {
      if(err.fromRegistry) {
        const state=new URL(err.authorizationUrl).searchParams.get("state");
        if(!state || !callbackUrl().startsWith("https://")) return void res.sendStatus(409);
        res.cookie(cookieName,proof(state),{secure:true,httpOnly:true,sameSite:"lax",path:"/",maxAge:600000});
      }
      return void res.json({ status: "authorize", authorizationUrl: err.authorizationUrl });
    }
    if (err instanceof GoogleAppMissing) return void res.status(409).json({ error: err.message });
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, id }, "MCP connection failed");
    await db
      .update(mcpServers)
      .set({ status: "error", lastError: message.slice(0, 800), updatedAt: new Date() })
      .where(eq(mcpServers.id, id))
      .catch(() => {});
    res.status(400).json({ error: message });
  }
});

/*
 * OAuth routing from the browser. This route does NOT carry bearer tokens — it is called by the
 * provider after Operator has logged in to it. Instead, it is secured by the state parameter: a
 * random value that we created at the start of the login and stored in this server line, only those
 * who have it belong to a process that we started ourselves. After the deletion, it is deleted, so a
 * second call is empty, which is why it is also in the exception list of lukasAuth — just like the
 * WhatsApp webhook, for the same reason.
 */
router.get("/lukas/mcp/callback", async (req, res) => {
  res.set({"Cache-Control":"no-store","Referrer-Policy":"no-referrer"});
  const code = typeof req.query.code === "string" ? req.query.code : undefined;
  const state = typeof req.query.state === "string" ? req.query.state : undefined;
  const oauthError = typeof req.query.error === "string" ? req.query.error : undefined;

  const page = (title: string, text: string) =>
    `<!doctype html><meta charset="utf-8"><title>${escapeText(title)}</title>` +
    `<body style="font-family:system-ui;background:#0b0b0d;color:#e7e7ea;padding:2rem;line-height:1.6">` +
    `<h2>${escapeText(title)}</h2><p>${escapeText(text)}</p>` +
    localizedCopy.pagePStyleColorAbF;

  // Someone who started on the plugin page belongs back there, with the window of that service open.
  const returned = (ok: boolean, url?: string) => {
    const app = url ? pluginAppFor(url) : undefined;
    if (!app) return false;
    res.redirect(303, `/plugins?connected=${ok ? 1 : 0}&app=${encodeURIComponent(app.id)}`);
    return true;
  };

  if (oauthError) {
    const [cancelled] = state ? await db.select().from(mcpServers).where(eq(mcpServers.oauthState, state)).catch(() => []) : [];
    if (returned(false, cancelled?.url)) return;
    return void res.status(400).send(page("Anmeldung abgebrochen", localizedCopy.providerReports(`${oauthError}`)));
  }
  if (!code || !state) {
    return void res.status(400).send(page(localizedCopy.incompleteReturnLine, localizedCopy.lacksCodeState));
  }

  let target: string | undefined;
  try {
    const [row] = await db.select().from(mcpServers).where(eq(mcpServers.oauthState, state));
    target = row?.url;
    if (!row) {
      // No suitable process: either haggled, already disengaged or too old.
      return void res
        .status(400)
        .send(page(localizedCopy.invalidReturnLine, localizedCopy.thereNoOpenProcessApplication));
    }

    if(row.slug.startsWith("registry-")){
      if(!(req.headers.cookie??"").split(/;\s*/).includes(cookieName+"="+proof(state)))
        return void res.sendStatus(400);
      const consumed=await db.update(mcpServers).set({oauthState:null})
        .where(and(eq(mcpServers.id,row.id),eq(mcpServers.oauthState,state))).returning({id:mcpServers.id});
      if(!consumed.length)return void res.sendStatus(400);
      res.clearCookie(cookieName,{secure:true,httpOnly:true,sameSite:"lax",path:"/"});
    }
    await connectAndListTools(row.id, code);
    logger.info({ server: row.name }, "MCP server authorized");
    if (returned(true, target)) return;
    res.send(
      page(
        "Verbunden",
        localizedCopy.nowConnectedLukasHisTools(`${row.name}`),
      ),
    );
  } catch (err) {
    logger.error("MCP callback failed");
    if (returned(false, target)) return;
    res.status(400).send(page("Connection failed", "Review the connection and try again."));
  }
});

const PatchBody = z.object({
  riskTier: z.enum(["R1", "R2", "R3"]).optional(),
  enabled: z.boolean().optional(),
  // Empty list means "automatically the first few" — see scheme.
  selectedTools: z.array(z.string().max(128)).max(60).optional(),
  access: z.object({
    version: z.literal(1),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    tools: z.array(z.string().regex(TOOL_NAME)).max(MAX_CATALOG),
    // Tools that may look something up without a question. Left out: the earlier choice stays for tools that remain.
    direct: z.array(z.string().regex(TOOL_NAME)).max(MAX_CATALOG).optional(),
  }).strict().optional(),
}).strict();

router.patch("/lukas/mcp/:id", async (req, res) => {
  const id = registrationId(req.params.id);
  const parsed = PatchBody.safeParse(req.body ?? {});
  if (!Number.isInteger(id) || !parsed.success) {
    return void res.status(400).json({ error: localizedCopy.invalidityEntry });
  }
  try {
    const {access,...settings} = parsed.data;
    const row = await db.transaction(async tx => {
      const [current] = await tx.select().from(mcpServers).where(eq(mcpServers.id,id)).for("update");
      if (!current) return;
      if (access && access.revision !== accessRevision(current)) return "stale";
      const changed = (settings.enabled !== undefined && settings.enabled !== current.enabled) ||
        (settings.riskTier !== undefined && settings.riskTier !== current.riskTier);
      const firstWorkspace = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" &&
        !current.toolsUpdatedAt && current.accessContract===null && !current.tools.length;
      let accessContract = current.accessContract;
      try {
        if (access) {
          const remaining = new Set(access.tools);
          accessContract=grantTools(current,access.tools,access.direct ?? directTools(current).filter(name => remaining.has(name)));
        }
        else if (changed && !firstWorkspace) accessContract=rotateGrant(current);
      } catch {
        // Disabling a malformed registration must remain possible.
        if (access || settings.enabled !== false) return "invalid";
      }
      const [updated] = await tx.update(mcpServers)
        .set({...settings,accessContract,updatedAt:new Date()})
        .where(eq(mcpServers.id,id)).returning();
      return updated;
    });
    if (!row) return void res.status(404).json({ error: localizedCopy.notFound });
    if (row === "invalid") return void res.status(400).json({error:"Invalid MCP tool grant"});
    if (row === "stale") return void res.status(409).json({error:"MCP permissions changed. Reload before saving."});
    res.json(serialize(row));
  } catch (err) {
    logger.error({ err }, "MCP server change failed");
    res.status(500).json({ error: "Failed to update" });
  }
});

router.delete("/lukas/mcp/:id", async (req, res) => {
  const id = registrationId(req.params.id);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: localizedCopy.invalidId });
  try {
    await db.delete(mcpServers).where(eq(mcpServers.id, id));
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "MCP servers failed to be deleted");
    res.status(500).json({ error: "Failed to delete" });
  }
});

export default router;
