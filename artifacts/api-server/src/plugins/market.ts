// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { rateLimit } from "express-rate-limit";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { providerSettings, saveProvider } from "./provider-settings";
import { browseRegistry, registryEnabled } from "./registry";
import { decrypt, encrypt, vaultReady } from "../lib/vault";
import {
  adId,
  callback,
  campaigns,
  changeCampaign,
  digits,
  exchange,
  googleId,
  googleUrl,
  gmailUnread,
  readGoogle,
  ready,
  session,
  type Access,
  type Campaign,
  type Plugin,
} from "./providers";

type Store = {
  query(
    sql: string,
    args: unknown[],
  ): Promise<{ rows: Record<string, unknown>[] }>;
};
type Gates = {
  stopped: () => Promise<boolean>;
  paused: () => boolean;
  studio: () => Promise<string[]>;
};
const plugins: Plugin[] = [
  "gmail",
  "drive",
  "google-ads",
  "meta-ads",
  "higgsfield",
];
const plugin = z.enum([
  "gmail",
  "drive",
  "google-ads",
  "meta-ads",
  "higgsfield",
]);
const digest = (s: string) =>
  createHash("sha256").update(s).digest("base64url");
const random = () => randomBytes(32).toString("base64url");
const cookieName = "__Host-lukas-plugin";
const approval = z
  .object({
    id: digits,
    operation: z.enum(["pause", "resume", "budget", "watch"]),
    cents: z.number().int().positive().max(100_000_000).nullable(),
  })
  .strict();
type Proposal = z.infer<typeof approval>;
type Review = Proposal & {
  nonce: string;
  until: number;
  account: string;
  currency: string;
  name: string;
  previous: Campaign["status"];
  budget: number | null;
  budgetRef: string | null;
};
type Row = {
  id: Plugin;
  secret: string | null;
  revision: number;
  pending: string | null;
  review: Review | null;
  rule: Review | null;
  last_read: Date | null;
  checked_at: Date | null;
  check_failed: boolean | null;
};

function bytes(value: unknown) {
  return z
    .string()
    .regex(/^[!-~]{1,8192}$/)
    .parse(value);
}
function open(row: Row): Access {
  if (!row.secret) throw Error("No connection");
  const parsed = JSON.parse(decrypt(row.secret)) as Access;
  if (
    parsed.id !== row.id ||
    !bytes(parsed.key) ||
    (adId(row.id) && !digits.safeParse(parsed.account).success)
  )
    throw Error("Binding");
  return parsed;
}
export async function studioKey(store: Store) {
  const result = await store.query(
    "SELECT id,secret FROM lukas_personal_plugins WHERE id=$1",
    ["higgsfield"],
  );
  const row = result.rows[0] as unknown as Row | undefined;
  return row?.secret
    ? open(row).key
    : process.env.HIGGSFIELD_API_KEY?.trim() || null;
}
export function trustedStudio(url: string) {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      ["mcp.higgsfield.ai", "platform.higgsfield.ai"].includes(u.hostname)
    );
  } catch {
    return false;
  }
}

function cap() {
  const cents = Number(process.env.LUKAS_AD_MAX_DAILY_CENTS);
  const currency = process.env.LUKAS_AD_CURRENCY;
  if (
    !currency ||
    !["EUR", "USD", "CHF", "GBP"].includes(currency) ||
    !Number.isSafeInteger(cents) ||
    cents < 1 ||
    cents > 100_000_000
  )
    return null;
  return { cents, currency };
}
const writes = () => process.env.LUKAS_AD_CHANGES === "true";
const watching = () => writes() && process.env.LUKAS_AD_AUTO_PAUSE === "true";
const enabled = () =>
  !!process.env.LUKAS_API_TOKEN?.trim() &&
  process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace";
const stopSql =
  "NOT EXISTS (SELECT 1 FROM lukas_notstopp WHERE id=1 AND aktiv)";
function check(item: Campaign, plan: Proposal) {
  const limit = cap();
  if (!writes() || item.id !== plan.id || item.status === "other")
    throw Error("Disabled");
  if (plan.operation === "watch") {
    if (
      !watching() ||
      item.status !== "active" ||
      !plan.cents ||
      !limit ||
      limit.currency !== item.currency ||
      plan.cents > limit.cents
    )
      throw Error("Watch");
  } else if (plan.operation === "pause") {
    if (item.status !== "active" || plan.cents !== null) throw Error("Pause");
  } else {
    if (!limit || limit.currency !== item.currency || !item.budget)
      throw Error("Limit");
    if (
      plan.operation === "resume" &&
      (plan.cents !== null ||
        item.status !== "paused" ||
        item.budget > limit.cents)
    )
      throw Error("Resume");
    if (
      plan.operation === "budget" &&
      (!plan.cents || plan.cents === item.budget || plan.cents > limit.cents)
    )
      throw Error("Budget");
  }
}

export function personalPlugins(db: Store, gates: Gates) {
  const owner = Router(),
    oauth = Router();
  const route =
    (fn: (req: Request) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (!enabled()) return void res.sendStatus(503);
      try {
        res.json(await fn(req));
      } catch (e) {
        res
          .status(e instanceof z.ZodError ? 400 : 409)
          .json({ error: "plugin_unavailable" });
      }
    };
  async function get(id: Plugin) {
    const record = (
      await db.query("SELECT * FROM lukas_personal_plugins WHERE id=$1", [id])
    ).rows[0];
    if (!record) throw Error("Missing");
    return record as unknown as Row;
  }
  async function guard(auto = false) {
    if (!enabled() || (auto && gates.paused()) || (await gates.stopped()))
      throw Error("Stopped");
  }
  async function update(sql: string, args: unknown[]) {
    const result = await db.query(sql + " RETURNING id", args);
    if (result.rows.length !== 1) throw Error("Conflict");
  }

  const ownerLimit = rateLimit({
    windowMs: 60_000,
    limit: 180,
    keyGenerator: () => "owner",
  });
  const callbackLimit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    keyGenerator: () => "oauth",
  });
  owner.post(
    "/plugins/registry",
    ownerLimit,
    route(async (req) => {
      await guard();
      return browseRegistry(req.body);
    }),
  );
  owner.post(
    "/plugins/setup/:provider",
    ownerLimit,
    route(async (req) => {
      await guard();
      return saveProvider(db, req.params.provider, req.body, req.get("origin"));
    }),
  );
  owner.get(
    "/plugins",
    ownerLimit,
    route(async () => {
      const { config, publicStatus } = await providerSettings(db);
      const rows = (
        await db.query(
          "SELECT * FROM lukas_personal_plugins WHERE id NOT LIKE 'setup:%'",
          [],
        )
      ).rows as unknown as Row[];
      const tools = await gates.studio().catch(() => []);
      const actions = await db.query(
        "SELECT id,provider,account,campaign,operation,outcome,detail,created_at FROM lukas_campaign_actions ORDER BY created_at DESC LIMIT 20",
        [],
      );
      const servers = await db.query(
        "SELECT id,name,url,status,enabled FROM lukas_mcp_servers WHERE slug LIKE 'registry-%' ORDER BY id DESC",
        [],
      );
      return {
        setup: publicStatus,
        registry: registryEnabled(),
        servers: servers.rows,
        vault: vaultReady(),
        studioTools: tools,
        studioEnv: !!process.env.HIGGSFIELD_API_KEY?.trim(),
        writes: writes(),
        watching: watching(),
        cap: cap(),
        actions: actions.rows,
        plugins: plugins.map((id) => {
          const row = rows.find((r) => r.id === id);
          return {
            id,
            ready: ready(id, config),
            connected: !!row?.secret,
            revision: row?.revision ?? 0,
            lastRead: row?.last_read ?? null,
            rule: row?.rule
              ? {
                  name: row.rule.name,
                  cents: row.rule.cents,
                  currency: row.rule.currency,
                  checked: row.checked_at,
                  failed: row.check_failed,
                }
              : null,
            pending: row?.pending ?? null,
          };
        }),
      };
    }),
  );

  owner.post("/plugins/:id/connect", ownerLimit, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled() || !vaultReady()) return void res.sendStatus(503);
    try {
      const id = plugin.parse(req.params.id);
      await guard();
      const { config } = await providerSettings(db);
      if (
        !ready(id, config) ||
        (id === "higgsfield" && process.env.HIGGSFIELD_API_KEY?.trim())
      )
        throw Error("Disabled");
      const account = adId(id) ? digits.parse(req.body.account) : "";
      await db.query(
        "INSERT INTO lukas_personal_plugins(id) VALUES ($1) ON CONFLICT DO NOTHING",
        [id],
      );
      if (googleId(id)) {
        const state = random(),
          verifier = random(),
          cookie = random();
        if (
          !config.google ||
          (req.get("origin") &&
            req.get("origin") !== new URL(callback()).origin)
        )
          throw Error("Site");
        const clientId = config.google.clientId;
        const url = googleUrl(id, state, digest(verifier), config.google);
        await update(
          `UPDATE lukas_personal_plugins SET state_digest=$2,verifier=$3,expires_at=now()+interval '10 minutes'
          WHERE id=$1 AND secret IS NULL AND pending IS NULL`,
          [
            id,
            digest(state + ":" + cookie),
            encrypt(
              JSON.stringify({
                id,
                account,
                verifier,
                clientId,
                redirect: callback(),
              }),
            ),
          ],
        );
        res.cookie(cookieName, cookie, {
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 600000,
        });
        res.json({ url });
      } else {
        const key = bytes(req.body.key);
        await update(
          "UPDATE lukas_personal_plugins SET secret=$2,revision=revision+1 WHERE id=$1 AND secret IS NULL AND pending IS NULL",
          [id, encrypt(JSON.stringify({ id, key, account }))],
        );
        res.json({ saved: true });
      }
    } catch {
      res.status(409).json({ error: "connection_failed" });
    }
  });

  // One fixed redirect, bound to the initiating browser, short-lived state and a PKCE verifier.
  oauth.get("/plugins/google/callback", callbackLimit, async (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    let connectedId: string | null = null;
    try {
      if (!enabled()) throw Error("Disabled");
      const state = z
        .string()
        .regex(/^[\w-]{43}$/)
        .parse(req.query.state);
      const cookie = (req.headers.cookie ?? "")
        .split(/;\s*/)
        .find((v) => v.startsWith(cookieName + "="))
        ?.slice(cookieName.length + 1);
      if (!cookie) throw Error("Cookie");
      const proof = digest(state + ":" + cookie);
      const result = await db.query(
        `UPDATE lukas_personal_plugins SET state_digest=NULL,revision=revision+1
        WHERE state_digest=$1 AND expires_at>now() AND secret IS NULL RETURNING id,verifier,revision`,
        [proof],
      );
      if (result.rows.length !== 1) throw Error("State");
      res.clearCookie(cookieName, {
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
      const row = result.rows[0];
      const { id, account, verifier, clientId, redirect } = JSON.parse(
        decrypt(String(row.verifier)),
      );
      const { config } = await providerSettings(db);
      if (
        row.id !== id ||
        !googleId(id) ||
        !ready(id, config) ||
        !config.google ||
        clientId !== config.google.clientId ||
        redirect !== callback()
      )
        throw Error("Invalid");
      await guard();
      const key = await exchange(
        id,
        bytes(req.query.code),
        verifier,
        config.google,
      );
      await update(
        `UPDATE lukas_personal_plugins SET secret=$2,verifier=NULL,expires_at=NULL,revision=revision+1
        WHERE id=$1 AND secret IS NULL AND state_digest IS NULL AND expires_at>now() AND revision=$3`,
        [
          id,
          encrypt(JSON.stringify({ id, key, account, clientId })),
          row.revision,
        ],
      );
      connectedId = id;
    } catch {
      /* Never echo provider text, authorization codes or credentials. */
    }
    res.redirect(
      303,
      connectedId
        ? "/plugins?connected=1&app=" + encodeURIComponent(connectedId)
        : "/plugins?connected=0",
    );
  });
  owner.post(
    "/plugins/:id/disconnect",
    ownerLimit,
    route(async (req) => {
      const id = plugin.parse(req.params.id);
      await update(
        `UPDATE lukas_personal_plugins SET secret=NULL,review=NULL,rule=NULL,checked_at=NULL,check_failed=NULL,
      state_digest=NULL,verifier=NULL,expires_at=NULL,last_read=NULL,revision=revision+1
      WHERE id=$1 AND revision=$2 AND pending IS NULL`,
        [id, z.number().int().parse(req.body.revision)],
      );
      return { removed: true };
    }),
  );
  owner.post(
    "/plugins/:id/read",
    ownerLimit,
    route(async (req) => {
      const id = plugin.parse(req.params.id);
      const { config, publicStatus } = await providerSettings(db);
      if (!ready(id, config) || id === "higgsfield") throw Error("Unsupported");
      const row = await get(id);
      await guard();
      const access = await session(
        open(row),
        config,
        publicStatus.google.source === "server",
      );
      await guard();
      const data = adId(id)
        ? { campaigns: await campaigns(access), account: access.account }
        : { items: await readGoogle(access) };
      await update(
        "UPDATE lukas_personal_plugins SET last_read=now() WHERE id=$1 AND revision=$2",
        [id, row.revision],
      );
      return { ...data, revision: row.revision };
    }),
  );
  async function current(row: Row, id: string, auto = false) {
    const { config, publicStatus } = await providerSettings(db);
    if (!adId(row.id) || !ready(row.id, config) || row.pending)
      throw Error("Blocked");
    await guard(auto);
    const access = await session(
      open(row),
      config,
      publicStatus.google.source === "server",
    );
    await guard(auto);
    const list = await campaigns(access, id);
    if (list.length !== 1 || list[0].id !== id) throw Error("Unknown");
    return { access, item: list[0] };
  }
  owner.post(
    "/plugins/:id/review",
    ownerLimit,
    route(async (req) => {
      const row = await get(plugin.parse(req.params.id));
      if (row.rule || req.body.revision !== row.revision)
        throw Error("Changed");
      const plan = approval.parse(req.body.plan);
      const { item, access } = await current(row, plan.id);
      check(item, plan);
      const review: Review = {
        ...plan,
        nonce: random(),
        until: Date.now() + 300000,
        account: access.account,
        currency: item.currency,
        name: item.name,
        previous: item.status,
        budget: item.budget,
        budgetRef: item.budgetRef,
      };
      await update(
        "UPDATE lukas_personal_plugins SET review=$3 WHERE id=$1 AND revision=$2 AND pending IS NULL",
        [row.id, row.revision, JSON.stringify(review)],
      );
      return review;
    }),
  );

  async function execute(row: Row, review: Review, auto = false) {
    const { item, access } = await current(row, review.id, auto);
    if (
      access.account !== review.account ||
      item.name !== review.name ||
      item.currency !== review.currency ||
      item.budget !== review.budget ||
      item.budgetRef !== review.budgetRef ||
      item.status !== review.previous
    )
      throw Error("Changed");
    check(item, review);
    if (!auto && Date.now() > review.until) throw Error("Expired");
    await guard(auto);
    if (review.operation === "watch" && !auto) {
      await update(
        `UPDATE lukas_personal_plugins SET rule=review, review=NULL,revision=revision+1,checked_at=NULL,check_failed=NULL
        WHERE id=$1 AND revision=$2 AND review->>'nonce'=$3 AND pending IS NULL AND rule IS NULL AND ${stopSql}`,
        [row.id, row.revision, review.nonce],
      );
      return { outcome: "armed" };
    }
    if (
      auto &&
      (review.operation !== "watch" ||
        !review.cents ||
        item.spend === null ||
        item.spend < review.cents)
    ) {
      if (item.spend === null) throw Error("No telemetry");
      return { outcome: "below" };
    }
    const operation = review.operation === "watch" ? "pause" : review.operation;
    const event = randomUUID();
    const detail = {
      name: item.name,
      currency: item.currency,
      before: item.status,
      budget: item.budget,
      requested: review.cents,
      spend: item.spend,
      automatic: auto,
    };
    const field = auto ? "rule" : "review";
    // Commit a durable unknown outcome BEFORE the provider request, also across process restarts.
    await update(
      `WITH reserved AS (
      UPDATE lukas_personal_plugins SET pending=$4,review=NULL,rule=NULL,revision=revision+1
      WHERE id=$1 AND revision=$2 AND ${field}->>'nonce'=$3 AND pending IS NULL AND ${stopSql}
      RETURNING id)
      INSERT INTO lukas_campaign_actions(id,provider,account,campaign,operation,detail)
      SELECT $4,id,$5,$6,$7,$8::jsonb FROM reserved`,
      [
        row.id,
        row.revision,
        review.nonce,
        event,
        access.account,
        item.id,
        operation,
        JSON.stringify(detail),
      ],
    );
    try {
      await guard(auto);
      check(item, review);
      if (!auto && Date.now() > review.until) throw Error("Expired");
      await changeCampaign(access, item, operation, auto ? null : review.cents);
      const after = await campaigns(access, item.id);
      if (
        after.length !== 1 ||
        after[0].id !== item.id ||
        after[0].currency !== item.currency ||
        (operation === "budget"
          ? after[0].budget !== review.cents ||
            after[0].budgetRef !== item.budgetRef
          : after[0].status !== (operation === "pause" ? "paused" : "active"))
      )
        throw Error("Not confirmed");
      await resolve(row.id, event, "verified");
      return { outcome: "verified" };
    } catch {
      return { outcome: "unknown" };
    }
  }

  async function resolve(
    id: Plugin,
    event: string,
    outcome: "verified" | "acknowledged",
  ) {
    await update(
      `WITH recorded AS (UPDATE lukas_campaign_actions SET outcome=$3
      WHERE provider=$1 AND id=$2 AND outcome='unknown' AND ($3='verified' OR created_at<now()-interval '2 minutes') RETURNING id)
      UPDATE lukas_personal_plugins SET pending=NULL,revision=revision+1
      WHERE id=$1 AND pending IN (SELECT id FROM recorded)`,
      [id, event, outcome],
    );
  }
  owner.post(
    "/plugins/:id/confirm",
    ownerLimit,
    route(async (req) => {
      const row = await get(plugin.parse(req.params.id));
      if (
        !row.review ||
        req.body.nonce !== row.review.nonce ||
        Date.now() > row.review.until
      )
        throw Error("Invalid");
      return execute(row, row.review);
    }),
  );
  owner.post(
    "/plugins/:id/acknowledge",
    ownerLimit,
    route(async (req) => {
      const row = await get(plugin.parse(req.params.id));
      if (
        !row.pending ||
        row.pending !== req.body.event ||
        req.body.checked !== true
      )
        throw Error("Invalid");
      await resolve(row.id, row.pending, "acknowledged");
      return { outcome: "acknowledged" };
    }),
  );
  owner.post(
    "/plugins/:id/unwatch",
    ownerLimit,
    route(async (req) => {
      const id = plugin.parse(req.params.id);
      await update(
        "UPDATE lukas_personal_plugins SET rule=NULL,review=NULL,revision=revision+1 WHERE id=$1 AND revision=$2 AND rule IS NOT NULL AND pending IS NULL",
        [id, z.number().int().parse(req.body.revision)],
      );
      return { outcome: "removed" };
    }),
  );

  let busy = false;
  async function tick() {
    if (busy || !enabled() || !watching() || gates.paused()) return;
    busy = true;
    try {
      const records = await db.query(
        "SELECT * FROM lukas_personal_plugins WHERE rule IS NOT NULL AND pending IS NULL",
        [],
      );
      for (const row of records.rows as unknown as Row[]) {
        if (!row.rule || !adId(row.id)) continue;
        let failed = false;
        try {
          await execute(row, row.rule, true);
        } catch {
          failed = true;
        }
        await db.query(
          "UPDATE lukas_personal_plugins SET checked_at=now(),check_failed=$3 WHERE id=$1 AND revision=$2",
          [row.id, row.revision, failed],
        );
      }
    } finally {
      busy = false;
    }
  }
  async function unreadGmail(): Promise<number | null> {
    if (!enabled() || gates.paused()) return null;
    const row = await get("gmail");
    if (!row.secret) return null;
    await guard(true);
    const { config, publicStatus } = await providerSettings(db);
    if (!ready("gmail", config)) return null;
    const access = await session(open(row), config, publicStatus.google.source === "server");
    await guard(true);
    const count = await gmailUnread(access);
    await guard(true);
    const current = await get("gmail");
    return current.secret && current.revision === row.revision ? count : null;
  }
  return { owner, oauth, tick, unreadGmail };
}
