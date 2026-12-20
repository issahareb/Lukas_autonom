// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesMcpMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { z } from "zod";
import { db } from "@workspace/db";
import { mcpServers } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import {
  connectAndListTools,
  AuthorizationRequired,
  slugify,
  callbackUrl,
} from "../lib/mcp";
import { logger } from "../lib/logger";

const router = Router();

/*
 * Tokens NEVER go to the browser. The dashboard needs status and tool list — access_token and
 * client_secret have lost nothing there, even behind the API authentication.
 */
const serialize = (r: typeof mcpServers.$inferSelect) => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  url: r.url,
  status: r.status,
  lastError: r.lastError,
  tools: r.tools.map((t) => ({ name: t.name, description: t.description })),
  selectedTools: r.selectedTools,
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
  const parsed = CreateBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    return void res.status(400).json({ error: localizedCopy.nameValidUrlAreRequired });
  }
  const url = new URL(parsed.data.url);
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    // The connection runs OAuth tokens. Without TLS, they are open.
    return void res.status(400).json({ error: localizedCopy.onlyHttpsAllowedExceptLocal });
  }

  try {
    // Keep Slug clear: it is in the tool name, and two servers with the same slug would overwrite
    // each other's tools.
    const existing = await db.select().from(mcpServers);
    const taken = new Set(existing.map((r) => r.slug));
    const base = slugify(parsed.data.name);
    let slug = base;
    for (let i = 2; taken.has(slug); i++) slug = `${base}_${i}`;

    const [row] = await db
      .insert(mcpServers)
      .values({ slug, name: parsed.data.name, url: parsed.data.url, status: "new" })
      .returning();
    res.status(201).json(serialize(row));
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
  const id = Number.parseInt(String(req.params.id), 10);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: localizedCopy.invalidId });

  try {
    const tools = await connectAndListTools(id);
    res.json({ status: "connected", tools: tools.length });
  } catch (err) {
    if (err instanceof AuthorizationRequired) {
      return void res.json({ status: "authorize", authorizationUrl: err.authorizationUrl });
    }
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
  const code = typeof req.query.code === "string" ? req.query.code : undefined;
  const state = typeof req.query.state === "string" ? req.query.state : undefined;
  const oauthError = typeof req.query.error === "string" ? req.query.error : undefined;

  const page = (title: string, text: string) =>
    `<!doctype html><meta charset="utf-8"><title>${title}</title>` +
    `<body style="font-family:system-ui;background:#0b0b0d;color:#e7e7ea;padding:2rem;line-height:1.6">` +
    `<h2>${title}</h2><p>${text}</p>` +
    localizedCopy.pagePStyleColorAbF;

  if (oauthError) {
    return void res.status(400).send(page("Anmeldung abgebrochen", localizedCopy.providerReports(`${oauthError}`)));
  }
  if (!code || !state) {
    return void res.status(400).send(page(localizedCopy.incompleteReturnLine, localizedCopy.lacksCodeState));
  }

  try {
    const [row] = await db.select().from(mcpServers).where(eq(mcpServers.oauthState, state));
    if (!row) {
      // No suitable process: either haggled, already disengaged or too old.
      return void res
        .status(400)
        .send(page(localizedCopy.invalidReturnLine, localizedCopy.thereNoOpenProcessApplication));
    }

    await connectAndListTools(row.id, code);
    logger.info({ server: row.name }, "MCP server authorized");
    res.send(
      page(
        "Verbunden",
        localizedCopy.nowConnectedLukasHisTools(`${row.name}`),
      ),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "MCP callback failed");
    res.status(400).send(page("Verbindung fehlgeschlagen", message));
  }
});

const PatchBody = z.object({
  riskTier: z.enum(["R1", "R2", "R3"]).optional(),
  enabled: z.boolean().optional(),
  // Empty list means "automatically the first few" — see scheme.
  selectedTools: z.array(z.string().max(120)).max(60).optional(),
});

router.patch("/lukas/mcp/:id", async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
  const parsed = PatchBody.safeParse(req.body ?? {});
  if (!Number.isInteger(id) || !parsed.success) {
    return void res.status(400).json({ error: localizedCopy.invalidityEntry });
  }
  try {
    const [row] = await db
      .update(mcpServers)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(mcpServers.id, id))
      .returning();
    if (!row) return void res.status(404).json({ error: localizedCopy.notFound });
    res.json(serialize(row));
  } catch (err) {
    logger.error({ err }, "MCP server change failed");
    res.status(500).json({ error: "Failed to update" });
  }
});

router.delete("/lukas/mcp/:id", async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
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
