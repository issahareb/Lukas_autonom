// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The interface for the iPhone app. For everything after the sign-in it speaks the same language as
 * the personal Lukas (artifacts/api-server), so the app needs one chat and not two.
 *
 * EVERY QUERY CARRIES THE ACCOUNT. A number in an address is only a wish; whether the conversation
 * belongs to the person who asks is part of the same statement that reads or changes it.
 */
import { mailboxRoutes, gmailReturn } from "./mailbox";
import { hasPersonalHistory, historyPage } from "./personal-history";
import { envelope,evidenceHash } from "@workspace/lukas-core/agent/execution-evidence";
import { validExit } from "./project-evidence";
import { actionCenter,observeAction } from "./action-center";
import { chatReviews, reviewAction } from "./action-book";
import { inTransaction } from "./db";
import { capacity, vaultRoutes } from "./vault";
import { chatStorage } from "./files";
import { paths, enabled } from "./modules";
import { exportMedia } from "../../../artifacts/api-server/src/lib/media-export-handler";
import express, { type NextFunction, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import multer from "multer";
import type pg from "pg";
import { allowed, ownProvider, recipients, scope } from "./permission";
import { logger } from "@workspace/lukas-core/logger";
import { positiveId } from "../../../artifacts/api-server/src/lib/attachment-content";
import { clientIp, createRateLimiter } from "../../../artifacts/api-server/src/lib/client-ip";
import { AlreadyUsed, NotFromApple, type AppleStore } from "./apple-store";
import { editRoutes } from "./image-edit";
import { deskRoutes } from "./desk";
import { Declined, type Chats } from "./chat";
import { githubLink } from "./project-github";
import { projectRun, projectState, projectActions, selection, control } from "./projects";
import { runInWorkspace, WorkspaceError } from "./workbench";
import { authorizeComputer, delegate, revoke, DelegationDenied } from "./computer-delegation";
import type { Computers } from "./computer";
import type { Config } from "./config";
import { describe, readType, usedStorage, type LoadedFile, type StoredFile } from "./files";
import { skillNotice } from "./workspace/store";
import { stripeEvents } from "./workspace/stripe-events";
import { shopSession,shopToken,shopPages } from "./workspace/shop";
import { workspaceRoutes, sharedResults, exportWorkspace } from "./workspace/workspace";
import { communityRoutes } from "./community";
import { learnedRoutes, sharePages } from "./learned";
import { Guests } from "./guests";
import { deleteAccount, Refused, xReturn, type Identity, type Outcome } from "./identity";
import { PhoneRequests, application, decision, validId } from "./phone-requests";
import { Invites } from "./invites";
import { activeGrants, grantInput, grantPlan } from "./temporary-plans";
import { News, newsPage } from "./news";
import type { Jobs } from "./jobs";
import { isOwnProvider, KeyRefused, Keys, OWN } from "./keys";
import { factsFrom, introduce, siteTask, siteText, webAddress } from "./meet";
import { Push } from "./push";
import { factor, planOf, PLANS, PRODUCTS, standing } from "./plans";
import { languageOf, refusal, texts, type Language } from "./texts";
import type { Outside } from "./tools";
import { isSpace } from "@workspace/lukas-core/agent/context-space";
import { SECRET } from "./memory-input";
import { remember } from "./memory";

type Parts = { pool: pg.Pool; config: Config; identity: Identity; store: AppleStore; chats: Chats; jobs: Jobs; web: Outside; guests?: Guests; news?: News; keys?: Keys; computers?: Computers; push?: Push; pulse?: number };
type Signed = Request & { account: string; token: string };
const MINUTE = 60_000, MAX_FILES = 5, FILE_COLUMNS = "f.id, f.message_id, f.filename, f.mime_type, f.size_bytes, f.created_at";


const language = (req: Request) => languageOf(req.headers["accept-language"]);
const bearer = (req: Request) => /^Bearer (\S{1,100})$/.exec(req.headers.authorization ?? "")?.[1];
/** The clock of the person, for "today" and for "it continues at five". */
function zoneOf(req: Request): string {
  const zone = String(req.headers["x-time-zone"] ?? "").slice(0, 60);
  try { if (/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(zone)) return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone; } catch { /* unknown name */ }
  return "Europe/Berlin";
}

export function createApp({ pool, config, identity, store, chats, jobs, web, computers, guests = new Guests(pool, identity, config), news = new News(pool, undefined), keys = new Keys(pool, undefined), push = new Push(pool, config), pulse: every = 15_000 }: Parts): express.Express {
  const lines = new PhoneRequests(pool);
  const acceptsLines = config.owners.size > 0;
  const invites = new Invites(pool, identity, config.owners, config.invitations);
  if (config.store) recipients(config);
  const app = express(), limited = createRateLimiter();
  app.disable("x-powered-by");
  const say = (req: Request) => texts(language(req));
  const missing = (req: Request) => new Declined(404, say(req).notFound);
  const limit = (count: number, windowMs: number, area: string) => (req: Request, _res: Response, next: NextFunction) =>
    next(limited(req, count, windowMs, area) ? undefined : new Declined(429, say(req).tooFast));

  app.use((_req, res, next) => { res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" }); next(); });
  // Before everything else, because the health check asks the database too. An IPv6 connection
  // owns a whole block of addresses, so the block counts and not the single address.
  app.use(rateLimit({ windowMs: MINUTE, limit: 900, standardHeaders: false, legacyHeaders: false, keyGenerator: (req) => ipKeyGenerator(clientIp(req)),
    handler: (req, _res, next) => next(new Declined(429, say(req).tooFast)) }));
  app.get(["/healthz", "/api/healthz"], async (_req, res) => { await pool.query("SELECT 1"); res.json({ status: "ok" }); });
  for (const key of Object.keys(paths) as Array<keyof typeof paths>) {
    if (!enabled(key)) app.use(paths[key], (req, _res, next) => next(missing(req)));
  }
  stripeEvents(app,pool,limit(300,MINUTE,"skill-stripe"));
  app.use(express.json({ limit: "1mb" }));

  // --- Without an account ---------------------------------------------------------------------
  app.get("/api/cloud", (_req, res) => {
    res.json({
      service: "lukas-cloud", push: push.ready, ...(config.store ? { storePolicy: 1 } : {}),
      signIn: { apple: !!config.apple, google: config.google?.client ?? null, x: config.x ? { client: config.x.client, redirect: xReturn(config.x.address) } : null, email: !!config.mail, invite: config.owners.size > 0, guest: config.guests?.questions ?? 0 },
      plans: Object.values(PLANS).map((plan) => ({
        name: plan.name, title: plan.title, products: Object.keys(PRODUCTS).filter((id) => PRODUCTS[id] === plan.name),
        factor: factor(plan), searches: plan.month?.searches ?? 0,
        atOnce: plan.turns, storage: capacity(plan).total, maxFile: capacity(plan).maxFile, messageFiles: plan.messageFiles, jobs: config.jobs ? plan.jobs : 0, computer: plan.computer && !!computers,
        ...(config.ide && plan.computer && computers ? { ide: true } : {}),
      })),
    });
  });
  const entry = limit(30, 10 * MINUTE, "sign-in");
  const enter = async (req: Request, res: Response, outcome: Outcome) => {
    if ("token" in outcome) return void res.json({ token: outcome.token, created: outcome.created });
    // The address is only claimed. The code goes out right away, the app shows where to type it.
    try { await identity.sendCode({ email: outcome.confirm }, language(req)); }
    catch (error) { if (!(error instanceof Refused) || error.reason !== "tooMany") throw error; }
    res.status(202).json(outcome);
  };
  app.post("/api/cloud/nonce", limit(60, 10 * MINUTE, "nonce"), async (_req, res) => { res.json({ nonce: await identity.nonce() }); });
  /** Whoever came with an invitation keeps their Lukas when they sign in. An answer that still runs is kept first. */
  const loose = async (req: Request) => {
    const account = await identity.account(bearer(req));
    if (account) await chats.endAll(account);
    return account;
  };
  app.post("/api/cloud/sign-in/apple", entry, async (req, res) => enter(req, res, await identity.apple(req.body ?? {}, await loose(req))));
  app.post("/api/cloud/sign-in/google", entry, async (req, res) => enter(req, res, await identity.google(req.body ?? {}, await loose(req))));
  app.post("/api/cloud/sign-in/x", entry, async (req, res) => enter(req, res, await identity.x(req.body ?? {}, await loose(req))));
  // X only returns to a web address. The code is worth nothing without the number that never left the app.
  app.get("/api/cloud/x/callback", limit(60, 10 * MINUTE, "x"), (req, res) => {
    const back = new URLSearchParams();
    for (const name of ["state", "code", "error"]) if (typeof req.query[name] === "string") back.set(name, String(req.query[name]).slice(0, 2048));
    res.redirect(302, "lukas://x?" + back);
  });
  app.use(["/api/cloud/sign-in/invite", "/api/cloud/invite", "/api/cloud/invites"], (req, _res, next) => next(config.store || !config.owners.size ? missing(req) : undefined));
  const invitation = limit(10, 10 * MINUTE, "invitation");
  app.post("/api/cloud/sign-in/invite", invitation, async (req, res) => enter(req, res, await invites.enter(req.body?.code)));
  app.post("/api/cloud/sign-in/guest", limit(10, 60 * MINUTE, "guest"), async (req, res) => enter(req, res, await guests.enter(req.body?.device)));
  app.post("/api/cloud/sign-in/email", limit(10, 10 * MINUTE, "mail"), async (req, res) => { await identity.sendCode(req.body ?? {}, language(req)); res.status(204).end(); });
  app.post("/api/cloud/sign-in/code", entry, async (req, res) => enter(req, res, await identity.withCode(req.body ?? {}, await loose(req))));
  app.post("/api/cloud/apple/notifications", async (req, res) => { await store.notified(req.body ?? {}, tx => skillNotice(pool, tx, config.app)); res.json({}); });

  // Notifications: a phone fetches its ticket here, whatever Lukas it belongs to, and a Lukas that runs somewhere else rings it.
  app.post("/api/cloud/push", limit(20, 10 * MINUTE, "push"), async (req, res) => { res.json(await push.register(req.body ?? {}, language(req))); });
  app.delete("/api/cloud/push", limit(20, 10 * MINUTE, "push"), async (req, res) => { await push.remove(req.body?.ticket); res.status(204).end(); });
  app.post("/api/cloud/push/send", limit(300, 10 * MINUTE, "push-send"), async (req, res) => { res.status({ sent: 204, gone: 404, tooMany: 429 }[await push.relay(req.body ?? {})]).end(); });

  // The links in a mail. A look at the page changes nothing, the button does. A mail program that offers
  // "unsubscribe" itself sends the same request without the page.
  for (const way of ["confirm", "off"] as const) {
    const page = (req: Request, res: Response, spoken: Language, done?: boolean) => res.status(done === false ? 410 : 200)
      .set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'").type("html").send(newsPage(way, String(req.query.t ?? ""), spoken, done));
    app.get("/api/cloud/news/" + way, limit(60, 10 * MINUTE, "news"), (req, res) => { page(req, res, language(req)); });
    app.post("/api/cloud/news/" + way, limit(60, 10 * MINUTE, "news"), async (req, res) => {
      const spoken = await (way === "confirm" ? news.confirm(req.query.t) : news.leave(req.query.t));
      if (!req.query.page) return void res.status(spoken ? 200 : 410).end();
      page(req, res, spoken ?? language(req), !!spoken);
    });
  }

  sharePages(app, pool, limit(90, MINUTE, "skill-view"));

  // --- From here on somebody is signed in -------------------------------------------------------
  shopSession(app,identity,entry);
  shopPages(app,pool,limit(90,MINUTE,"skill-shop"));
  sharedResults(app, pool, limit(60, MINUTE, "workspace-link"));
  app.get("/api/plugins/google/callback", limit(60, MINUTE, "gmail-callback"), gmailReturn);
  const who = (req: Request) => (req as Signed).account;
  // Signed computer requests share an account budget across devices, not a
  // household NAT address. The global IP guard still runs before authentication.
  const computerLimit = (count: number) => rateLimit({
    windowMs: MINUTE, limit: count, standardHeaders: false, legacyHeaders: false,
    keyGenerator: req => who(req),
    handler: (req, _res, next) => next(new WorkspaceError(429, "frequency", say(req).tooFast)),
  });

  const runLimit = computerLimit(12);
  const checkComputer = async (account: string) => {
    if (!config.ide || !computers || !(await planOf(pool, account, config.grants)).plan.computer)
      throw new WorkspaceError(403, "unavailable", "Computer unavailable");
    if (!await allowed(pool, config, account)) throw new WorkspaceError(403, "access", "Check AI consent");
    return computers;
  };

  // A distinct scheme and a single terminal route. Never turn a lease into a signed-in session.
  app.post("/api/cloud/computer/bridge", async (req, res, next) => {
    const key = /^Computer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
    const grant = await authorizeComputer(pool, key, req.body);
    if (req.body.action === "close") { res.status(204).end(); return; }
    const machine = await checkComputer(grant.account);
    if (grant.lease) { res.json({ lease: grant.lease, target: grant.target, autonomous:grant.autonomous, project: (await selection(pool,grant.account))?.name }); return; }
    if (!grant.active) throw missing(req);
    if (req.body.action === "status") { const {standing}=await import("./plans");
      const state=await standing(pool,grant.account,config.grants);
      res.json({ state: await machine.status(grant.account), funded:!state.saving && state.left.strong>0 }); return; }
    const attempt=req.get("x-lukas-attempt");
    const id=req.body.action==="progress"?req.body.operation:req.body.operation?.requestID;
    if(attempt!==undefined && (!/^[0-9a-f-]{36}$/i.test(attempt)||typeof id!=="string"))throw missing(req);
    const frame=(result:unknown,input:string)=>attempt ? {result,proof:envelope(key!,{action:id,attempt},
      [req.body.turn,req.body.conversation,input],result)}:result;
    res.locals.frame=(value:unknown)=>frame(value,evidenceHash(req.body.operation));
    if (req.body.action==="progress") {
      const row=(await pool.query("SELECT * FROM project_runs WHERE account_id=$1 AND turn_id=$2 AND id=$3",
        [grant.account,req.body.turn,req.body.operation])).rows[0];
      if(!row || (row.bridge_nonce??undefined)!==attempt) throw missing(req);
      if(["waiting","authorized","active","stopping"].includes(row.phase)) res.status(202).json({pending:true});
      else {
        const confirmed=validExit(row);
        res.json(frame({output:confirmed?row.output:"Execution unconfirmed",code:confirmed?row.code:null,
          truncated:row.truncated,timedOut:row.code===124,lost:!confirmed},row.bridge_digest));
      }
      return;
    }
    Object.assign(req, { account: grant.account });
    res.locals.computerActive = grant.active;
    next();
  }, runLimit, async (req, res) => {
    const cancel = new AbortController();
    const active: () => Promise<boolean> = res.locals.computerActive;
    if (computers && projectActions.includes(req.body.operation?.kind)) {
      let accepted=false;
      try {
        const receipt=await projectRun({pool,config,machines:computers,web,account:who(req)},req.body.operation,cancel,{
          direct:false,live:active,turn:req.body.turn,
          bridge:req.get("x-lukas-attempt")?{input:evidenceHash(req.body.operation),attempt:req.get("x-lukas-attempt")!}:undefined,
          accepted:()=>{ accepted=true; if(!res.destroyed) res.status(202).json({pending:true}); }
        });
      if(!accepted && !res.destroyed)res.json(res.locals.frame(receipt));
      } catch(error) { if(!accepted) throw error; }
      return;
    }
    res.once("close", () => { if (!res.writableEnded) cancel.abort(); });
    res.json(res.locals.frame(await runInWorkspace(pool, config, computers, who(req), req.body.operation, cancel,
      async () => await active() && await allowed(pool, config, who(req)))));
  });

  app.use("/api", async (req, _res, next) => {
    const token = bearer(req) ?? shopToken(req), account = await identity.account(token);
    if (!token || !account) throw new Declined(401, say(req).signIn);
    Object.assign(req, { account, token });
    next();
  });
  app.post("/api/cloud/computer/delegate", computerLimit(60), async (req, res) => {
    if (!bearer(req)) throw missing(req);
    await checkComputer(who(req));
    res.json(await delegate(pool, (req as Signed).token, who(req), req.body));
  });
  app.post("/api/cloud/computer/revoke", computerLimit(60), async (req, res) => {
    if (!bearer(req)) throw missing(req);
    await revoke(pool, (req as Signed).token, req.body?.link);
    res.status(204).end();
  });

  mailboxRoutes(app, pool, config.secret, who, bearer, limit(30, MINUTE, "mailbox"), limit(8, 10 * MINUTE, "mail-connect"));

  vaultRoutes(app, pool, config, who);
  const approvalRequired = (req: Request) => new Declined(409, language(req) === "de" ? "Bitte prüfe die KI-Freigabe unter Lukas." : "Check AI permission under Lukas.");
  app.put("/api/cloud/permission", async (req, res) => {
    if (!config.store) throw missing(req);
    const ids: unknown = req.body?.providers;
    const expected = scope(config, await ownProvider(pool, config, who(req)));
    if (!Array.isArray(ids) || !ids.every(id => typeof id === "string") || JSON.stringify(ids.sort()) !== expected) throw approvalRequired(req);
    await pool.query("UPDATE accounts SET ai_scope=$2, ai_allowed_at=now() WHERE id=$1", [who(req), expected]);
    res.status(204).end();
  });
  app.delete("/api/cloud/permission", async (req, res) => {
    if (!config.store) throw missing(req);
    await pool.query("UPDATE accounts SET ai_scope=NULL, ai_allowed_at=NULL WHERE id=$1", [who(req)]);
    await chats.endAll(who(req));
    res.status(204).end();
  });
  app.get("/api/cloud/account", async (req, res) => {
    const account = who(req), { plan, until, temporary } = await planOf(pool, account, config.grants);
    const owner = await invites.isOwner(account);
    const { rows: [row] } = await pool.query<{ name: string; email: string; ways: string[]; mailbox: string | null; renews: boolean | null; profile: object; met: boolean; invited: boolean; guest: number | null }>(
      `SELECT name, email, profile, (SELECT revision FROM home_mailboxes WHERE account_id=$1 AND sealed IS NOT NULL) AS mailbox, guest_left AS guest, met_at IS NOT NULL AS met, EXISTS (SELECT 1 FROM invites WHERE account_id=$1 AND revoked_at IS NULL AND ends_at>now()) AS invited, (SELECT coalesce(array_agg(provider ORDER BY provider),'{}') FROM identities WHERE account_id=$1) AS ways,
         (SELECT renews FROM purchases WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY plan='max' DESC, expires_at DESC LIMIT 1) AS renews
       FROM accounts WHERE id=$1`, [account]);
    res.json({ ...(config.store ? { aiAllowed: await allowed(pool, config, account) } : {}), id: account, name: row.name, email: row.email, signIn: row.ways, plan: plan.name, title: plan.title, until: until?.toISOString() ?? null, renews: until ? row.renews : null,
      personalKnowledge: await chats.personalStatus(account),
      ...(await hasPersonalHistory(pool,account) ? { personalHistory: true } : {}),
      mailbox: row.mailbox, storage: { used: await usedStorage(pool, account), ...capacity(plan), ...(capacity(plan).maxFile ? { chatLimit: plan.storage, chatUsed: await chatStorage(pool,account) } : {}) }, profile: row.profile, met: row.met, invited: row.invited, guest: row.guest, computer: await computers?.info(account) ?? null, phoneRequests: acceptsLines && row.ways.length > 0 && row.guest === null, owner,
      ...(owner && !config.store ? { canGrantPlans: true } : {}), ...(temporary ? { temporaryPlan: true } : {}),
      news: news.enabled, ownKeys: keys.enabled ? (await keys.list(account)).map((key) => key.provider) : null });
  });
  app.get("/api/cloud/personal-history", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const account = who(req), { section, before, room } = req.query;
    const cursor = before === undefined ? Number.MAX_SAFE_INTEGER : Number(before);
    const id = typeof room === "string" ? positiveId(room) : undefined;
    if (typeof section !== "string" || !Number.isSafeInteger(cursor) || cursor <= 0 ||
        (room !== undefined && !id) || !(await hasPersonalHistory(pool,account))) throw missing(req);
    const rows = await historyPage(pool,account,section,cursor,id || undefined);
    if (!rows) throw missing(req);
    res.json(rows);
  });
  app.delete("/api/cloud/account", async (req, res) => {
    const account = who(req);
    await chats.endAll(account);
    // Apple being unreachable must not keep anybody's data here.
    const apple = await identity.revokeApple(req.body?.appleCode).catch(() => false);
    await deleteAccount(pool, account);
    res.json({ apple });
  });
  app.post("/api/cloud/sign-out", async (req, res) => { await identity.signOut((req as Signed).token); res.status(204).end(); });
  app.post("/api/cloud/purchase", limit(60, 10 * MINUTE, "purchase"), async (req, res) => {
    await store.claim(who(req), req.body?.signed);
    const { plan, until } = await planOf(pool, who(req), config.grants);
    res.json({ plan: plan.name, title: plan.title, until: until?.toISOString() ?? null });
  });
  editRoutes(app, pool, config, chats, keys, who, limit(6, MINUTE, "image-edit"));
  deskRoutes(app, pool, chats, who, limit(75, MINUTE, "desk"), limit(5, 15 * MINUTE, "chat-unlock"));
  learnedRoutes(app, pool, who, req => language(req) === "de", limit(120, MINUTE, "skills"), (account, prompt, evidence) => chats.aside(account, prompt, evidence));
  workspaceRoutes(app, pool, who, account => invites.isOwner(account), limit(100, MINUTE, "workspace"), config.app, store);
  communityRoutes(app, pool, who, account => invites.isOwner(account));
  // --- Getting to know each other -------------------------------------------------------------------
  app.put("/api/cloud/profile", async (req, res) => { await introduce(pool, who(req), Object(req.body)); res.status(204).end(); });
  app.post("/api/cloud/meet/website", limit(12, 60 * MINUTE, "website"), async (req, res) => {
    if (!await allowed(pool, config, who(req))) throw approvalRequired(req);
    const address = webAddress(req.body?.website);
    if (!address) throw new Declined(422, say(req).siteAddress);
    const text = await siteText(web, address, AbortSignal.timeout(20_000)).catch(() => undefined);
    if (!text) throw new Declined(422, say(req).site);
    // The address and page were fine. A missing model, a budget limit or a timeout
    // should not send someone back to edit their address.
    const summary = await chats.aside(who(req), siteTask(language(req)), text).catch(() => undefined);
    if (!summary?.trim()) throw new Declined(422, say(req).siteSummary);
    const facts = factsFrom(summary, 10);
    if (!facts.length) throw new Declined(422, say(req).siteNoFacts);
    res.json({ facts });
  });
  // The words of the other AI are only taken apart here. What is kept, the person decides.
  // Bound one preview request only. An account can import any number of batches.
  const previewSize = 10_000;
  app.post("/api/cloud/meet/memories", limit(30, 10 * MINUTE, "memories"), (req, res) => { res.json({ facts: factsFrom(String(req.body?.text ?? ""), previewSize) }); });
  // Whoever moves in with years of projects sends them in parts. Nothing is kept twice, so a part can be sent again.
  app.post("/api/cloud/facts", limit(120, 10 * MINUTE, "facts"), async (req, res) => {
    const facts = (Array.isArray(req.body?.facts) ? req.body.facts : []).filter((fact: unknown) => typeof fact === "string").slice(0, 500).filter((fact: string) =>
      fact.trim().length >= 4 && fact.length <= 20_000 && /\p{L}{2}/u.test(fact) &&
      !SECRET.test(fact) && !fact.includes("\0"));
    res.json({ saved: facts.length ? await remember(pool, who(req), facts) : 0 });
  });

  // --- Keys the person brought along (keys.ts) --------------------------------------------------------
  app.get("/api/cloud/keys", async (req, res) => { res.json(await keys.list(who(req))); });
  app.put("/api/cloud/keys/:provider", limit(20, 60 * MINUTE, "keys"), async (req, res) => {
    const { provider } = req.params;
    if (!keys.enabled || !isOwnProvider(provider)) throw missing(req);
    try { await keys.save(who(req), provider, req.body?.key); }
    catch (error) { if (error instanceof KeyRefused) throw new Declined(error.reason === "away" ? 502 : 422, say(req).ownKey[error.reason](OWN[provider].name)); throw error; }
    res.json(await keys.list(who(req)));
  });
  app.delete("/api/cloud/keys/:provider", async (req, res) => {
    if (!isOwnProvider(req.params.provider)) throw missing(req);
    await keys.remove(who(req), req.params.provider);
    res.json(await keys.list(who(req)));
  });

  // The account comes exclusively from authentication. A request never orders a line.
  const conflict = (req:Request) => new Declined(409, language(req)==="de"
    ? "Antrag nicht verfügbar. Bitte aktualisieren." : "Request unavailable. Please refresh.");
  app.get("/api/cloud/phone-request", async (req,res)=>{
    res.json({request:await lines.current(who(req))});
  });
  app.post("/api/cloud/phone-request",limit(5,60*MINUTE,"phone-request"),async(req,res)=>{
    if(!acceptsLines) throw missing(req);
    const input=application(req.body);
    if(!input) throw new Declined(400,language(req)==="de"?"Land und Vorwahl prüfen.":"Check the country and area code.");
    const result=await lines.submit(who(req),input);
    if(!result) throw conflict(req);
    res.status(201).json(result);
  });
  app.delete("/api/cloud/phone-request/:id",async(req,res)=>{
    const id=req.params.id;
    if(!validId(id) || !await lines.cancel(who(req),id)) throw missing(req);
    res.status(204).end();
  });
  app.use("/api/cloud/phone-review",async(req,_res,next)=>next(
    acceptsLines && await invites.isOwner(who(req)) ? undefined : missing(req)));
  app.get("/api/cloud/phone-review",async(_req,res)=>{res.json(await lines.queue());});
  app.put("/api/cloud/phone-review/:id",limit(60,60*MINUTE,"phone-review"),async(req,res)=>{
    const answer=decision(req.body), id=req.params.id;
    if(!answer || !validId(id)) throw new Declined(400,language(req)==="de"?"Zuweisung prüfen.":"Check the assignment.");
    if(!await lines.resolve(id,answer)) throw conflict(req);
    res.status(204).end();
  });

  // --- Invitations ------------------------------------------------------------------------------------
  app.post("/api/cloud/invite", invitation, async (req, res) => { await invites.redeem(req.body?.code, who(req)); res.status(204).end(); });
  // For everybody else these addresses do not exist.
  const trials = "/api/cloud/temporary-plans";
  app.use(trials, async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next(!config.store && await invites.isOwner(who(req)) ? undefined : missing(req));
  });
  app.get(trials, async (_req, res) => { res.json(await activeGrants(pool)); });
  app.post(trials, limit(30, 60 * MINUTE, "temporary-plans"), async (req, res) => {
    const de = language(req) === "de";
    const input = grantInput(req.body);
    if (!input) throw new Declined(400, de ? "Prüfe E-Mail-Adresse, Tarif und Laufzeit." : "Check the email, plan and duration.");
    const result = await grantPlan(pool, config.grants, who(req), input);
    if (result === "unavailable") throw new Declined(404, de
      ? "Wähle ein anderes aktives Konto mit bestätigter E-Mail-Adresse." : "Choose another active account with a verified email.");
    if (result === "conflict") throw new Declined(409, de
      ? "Prüfe den aktuellen Tarif und die aktiven Testzugänge. Es wurde nichts geändert."
      : "Check the current plan and active trials. Nothing changed.");
    res.status(201).json(result);
  });
  app.delete("/api/cloud/temporary-plans/:id", async (req, res) => {
    if (!validId(req.params.id)) throw missing(req);
    await pool.query(`UPDATE temporary_plans SET revoked_at=pool_now(),revoked_by=$2
      WHERE id=$1 AND revoked_at IS NULL AND ends_at>pool_now()`, [req.params.id,who(req)]);
    res.status(204).end();
  });

  app.use("/api/cloud/invites", async (req, _res, next) => next(await invites.isOwner(who(req)) ? undefined : missing(req)));
  app.get("/api/cloud/invites", async (_req, res) => { res.json(await invites.list()); });
  app.post("/api/cloud/invites", limit(30, 60 * MINUTE, "invites"), async (req, res) => {
    const made = await invites.create(Object(req.body));
    if (typeof made === "string") throw new Declined(409, made === "many" ? say(req).tooManyInvites : say(req).invitesGiven);
    res.status(201).json(made);
  });
  app.delete("/api/cloud/invites/:id", async (req, res) => { if (!await invites.revoke(positiveId(req.params.id) ?? 0)) throw missing(req); res.status(204).end(); });

  // --- News by e-mail ------------------------------------------------------------------------------------
  app.get("/api/cloud/news", async (req, res) => { res.json(await news.standing(who(req), language(req))); });
  app.put("/api/cloud/news", limit(10, 60 * MINUTE, "news-answer"), async (req, res) => {
    const done = await news.answer(who(req), req.body?.answer, language(req)).catch((error) => { logger.warn({ err: String(error) }, "Confirmation mail not sent"); throw new Declined(502, say(req).refused.mail); });
    if (!done) throw missing(req);
    res.json(await news.standing(who(req), language(req)));
  });
  app.use("/api/cloud/news-mails", async (req, _res, next) => next(news.enabled && await invites.isOwner(who(req)) ? undefined : missing(req)));
  app.get("/api/cloud/news-mails", async (_req, res) => { res.json(await news.list()); });
  app.post("/api/cloud/news-mails", async (req, res) => { const mail = await news.write(Object(req.body)); if (!mail) throw new Declined(400, say(req).newsWrite); res.status(201).json(mail); });
  app.put("/api/cloud/news-mails/:id", async (req, res) => { const mail = await news.write(Object(req.body), positiveId(req.params.id) ?? -1); if (!mail) throw new Declined(400, say(req).newsWrite); res.json(mail); });
  app.delete("/api/cloud/news-mails/:id", async (req, res) => { if (!await news.remove(positiveId(req.params.id) ?? 0)) throw missing(req); res.status(204).end(); });
  app.post("/api/cloud/news-mails/:id/test", limit(20, 60 * MINUTE, "news-test"), async (req, res) => {
    const done = await news.test(positiveId(req.params.id) ?? 0, who(req)).catch((error) => { logger.warn({ err: String(error) }, "Test mail not sent"); throw new Declined(502, say(req).refused.mail); });
    if (!done) throw missing(req);
    res.status(204).end();
  });
  app.post("/api/cloud/news-mails/:id/send", async (req, res) => { if (!await news.release(positiveId(req.params.id) ?? 0)) throw new Declined(409, say(req).newsTest); res.status(202).end(); });

  const factId = (value: unknown) => {
    const n = typeof value === "string" ? Number(value) : NaN;
    return Number.isSafeInteger(n) && n > 0 && String(n) === value ? n : undefined;
  };
  app.get("/api/cloud/facts", async (req, res) => {
    // Older clients expect the full array. New clients page by stable id even during inserts/deletions.
    const page = req.query.limit !== undefined || req.query.before !== undefined;
    const before = req.query.before === undefined ? null : factId(req.query.before);
    const size = req.query.limit === undefined ? 100 : positiveId(req.query.limit);
    if (!size || (req.query.before !== undefined && !before)) throw new Declined(400, say(req).refused.invalid);
    const space = req.query.space;
    if (space !== undefined && !isSpace(space)) throw new Declined(400, say(req).refused.invalid);
    const rows = await pool.query(`SELECT id::float8 AS id,text,created_at AS "createdAt",
        context_space AS "contextSpace",goal_refs AS "goalRefs" FROM facts
      WHERE account_id=$1 AND ($2::bigint IS NULL OR id<$2)
        AND ($4::text IS NULL OR context_space=$4 OR ($4='unsorted' AND context_space IS NULL))
      ORDER BY facts.id DESC LIMIT $3`, [who(req), before, page ? Math.min(size, 200) : null, space ?? null]);
    res.json(rows.rows);
  });
  app.delete("/api/cloud/facts/:id", async (req, res) => {
    if (!(await pool.query("DELETE FROM facts WHERE id=$1 AND account_id=$2", [factId(req.params.id) ?? 0, who(req)])).rowCount) throw missing(req);
    res.status(204).end();
  });
  // Jobs are planned in the conversation. Here they are seen and ended.
  app.get("/api/cloud/jobs", async (req, res) => { res.json(await jobs.list(who(req))); });
  app.delete("/api/cloud/jobs/:id", async (req, res) => { if (!await jobs.remove(who(req), positiveId(req.params.id) ?? 0)) throw missing(req); res.status(204).end(); });
  app.post("/api/cloud/jobs/:id/resume", async (req, res) => { if (!await jobs.resume(who(req), positiveId(req.params.id) ?? 0)) throw missing(req); res.status(204).end(); });
  // Account from the authenticated session only. Never allocate, wake or run
  // a machine just to show its state on a phone.
  const projectPath="/api/cloud/computer/projects";
  app.get(projectPath,computerLimit(120),async(req,res)=>{
    if(!bearer(req)) throw missing(req);
    res.json(await projectState(pool,who(req),(req as Signed).token,req.query.link));
  });
  app.get(projectPath+"/:id",computerLimit(120),async(req,res)=>{
    if(!bearer(req)||!validId(String(req.params.id).toLowerCase())) throw missing(req);
    const {rows:[result]}=await pool.query("SELECT output FROM project_runs WHERE account_id=$1 AND id=$2 AND (heartbeat>now()-interval '30 days' OR phase IN ('active','waiting','authorized'))",[who(req),req.params.id]);
    if(!result) throw missing(req);
    res.json(result);
  });
  app.post(projectPath+"/control",computerLimit(90),async(req,res)=>{
    if(!bearer(req)) throw missing(req);
    const action=req.body?.action;
    if(!["stop","haltTask","disconnect"].includes(action)) await checkComputer(who(req));
    if(action==="connect"||action==="finish"||action==="disconnect"){
      try{await githubLink(pool,who(req),config.secret)(action);}
      catch{throw new WorkspaceError(409,"github","Check GitHub App configuration or authorization");}
      res.json({ok:true});return;
    }
    await control(pool,who(req),req.body??{},(req as Signed).token);
    res.json({ok:true});
  });
  app.post(projectPath,runLimit,async(req,res)=>{
    const session=bearer(req), account=who(req);
    if(!session) throw missing(req);
    const machines=await checkComputer(account);
    const {githubToken="",...operation}=req.body??{};
    if(req.body) delete req.body.githubToken;
    if(typeof githubToken!=="string" || (githubToken && !["checkout","publish"].includes(operation.kind))) throw missing(req);
    const token=githubToken || (["checkout","publish"].includes(operation.kind)
      ? await githubLink(pool,account,config.secret)("token") : "");
    // A closed phone doesn't revoke an accepted command. An explicit stop,
    // a changed project, the emergency stop and a lost session do.
    let accepted=false;
    const running=projectRun({pool,config,machines,web,account},operation,new AbortController(),{
      direct:true,session,token,live:async()=>await identity.account(session)===account,
      accepted:()=>{ accepted=true; if(!res.destroyed) res.status(202).json({ok:true}); }
    });
    try { await running; }
    catch(error) { if(accepted) return; if(error instanceof WorkspaceError) throw error; throw new WorkspaceError(503,"unknown","Check project history"); }
  });
  app.get("/api/cloud/computer/status", computerLimit(30), async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!config.ide || !computers) throw missing(req);
    const account = who(req);
    const { plan } = await planOf(pool, account, config.grants);
    if (!plan.computer) throw new Declined(403, "Computer unavailable");
    res.json({ state: await computers.status(account) });
  });

  // A read-only progress check never starts a computer or exposes another
  // account's work, file names, commands or results.
  app.get("/api/cloud/computer/run/:id", computerLimit(180), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const id = req.params.id;
    if (typeof id !== "string" || !validId(id.toLowerCase())) throw missing(req);
    const { rows: [row] } = await pool.query<{ executing: boolean }>(
      "SELECT executing FROM ide_runs WHERE account_id=$1 AND request_id=$2 AND NOT cancelled AND until_at>now()",
      [who(req), id]);
    if (!row) throw missing(req);
    res.json({ phase: row.executing ? "running" : "preparing" });
  });
  app.post("/api/cloud/computer/run", runLimit, async (req, res) => {
    const cancel = new AbortController();
    res.once("close", () => { if (!res.writableEnded) cancel.abort(); });
    res.set("Cache-Control", "no-store").json(await runInWorkspace(pool, config, computers, who(req), req.body, cancel));
  });
  /** Lukas' computer with everything on it. The account says whether there is one. */
  app.delete("/api/cloud/computer", async (req, res) => { await computers?.wipe(who(req));
    await pool.query("DELETE FROM computer_projects WHERE account_id=$1",[who(req)]);
    await pool.query("DELETE FROM project_runs WHERE account_id=$1",[who(req)]);
    await pool.query("DELETE FROM computer_delegations WHERE account_id=$1",[who(req)]);
    res.status(204).end(); });
  app.get("/api/cloud/export", limit(10, 60 * MINUTE, "export"), async (req, res) => {
    const list = async (sql: string) => (await pool.query(sql, [who(req)])).rows;
    res.set("Content-Disposition", 'attachment; filename="lukas-export.json"').json({
      temporaryPlans: await list("SELECT plan,created_at,ends_at,revoked_at FROM temporary_plans WHERE account_id=$1 ORDER BY created_at"),
      phoneRequest: await lines.current(who(req)),
      workspace: await exportWorkspace(pool, who(req)),
      account: (await list("SELECT name, email, profile, created_at, ai_scope, ai_allowed_at FROM accounts WHERE id=$1"))[0], facts: await list("SELECT text, created_at, context_space, goal_refs FROM facts WHERE account_id=$1 ORDER BY id"),
      actions: await list(`SELECT a.id,a.conversation_id,a.tool,a.state,a.observation,a.created_at,a.changed_at
        FROM chat_actions a JOIN conversations c ON c.id=a.conversation_id
        WHERE a.account_id=$1 AND c.account_id=$1 AND c.lock_hash IS NULL ORDER BY a.id`),
      vault: await list("SELECT id,name,bytes,archived FROM vault_files WHERE account_id=$1 AND ready"),
      projectBooks: await list("SELECT id,title,instructions,sources,history FROM project_books WHERE account_id=$1"),
      lockedChats: await list("SELECT id FROM conversations WHERE account_id=$1 AND lock_hash IS NOT NULL"),
      conversations: await list(`SELECT c.id, c.title, c.created_at, c.archived, c.pinned,
          (SELECT coalesce(json_agg(json_build_object('role',m.role,'content',m.content,'at',m.created_at,'steps',m.steps,'rating',m.rating,'note',m.note) ORDER BY m.id),'[]') FROM messages m WHERE m.conversation_id=c.id) AS messages,
          (SELECT coalesce(json_agg(json_build_object('id',f.id,'name',f.filename,'type',f.mime_type,'bytes',f.size_bytes) ORDER BY f.id),'[]') FROM files f WHERE f.conversation_id=c.id) AS files
        FROM conversations c WHERE c.account_id=$1 AND c.lock_hash IS NULL ORDER BY c.id`),
      jobs: await list("SELECT title, instruction, at AS time, days, zone, next_at, created_at FROM jobs WHERE account_id=$1 ORDER BY id"),
      skills: await list("SELECT title,keywords,items,trace,shared_title,shared_items,imported,automatic,evolve,revision,approved,note,scope,saved_at FROM learned_skills WHERE account_id=$1"),
      history: await list("SELECT s.title,h.revision,h.snapshot,h.saved_at FROM skill_history h JOIN learned_skills s ON s.id=h.skill WHERE s.account_id=$1"),
      recommendations: await list("SELECT accepted_at, newcomer=$1 AS received FROM recommendations WHERE inviter=$1 OR newcomer=$1"),
      skillReports: await list("SELECT reason,reported_at FROM skill_reports WHERE reporter=$1"),
      purchases: await list("SELECT product, expires_at FROM purchases WHERE account_id=$1"),
      news: await list("SELECT email, state, answer, wording, asked_at, confirmed_at, ended_at FROM news_consents WHERE account_id=$1"),
    });
  });

  // --- The same addresses as the personal Lukas --------------------------------------------------
  app.get("/api/lukas/status", async (req, res) => {
    const { rows: [row] } = await pool.query<{ facts: number; last: Date | null }>(
      `SELECT (SELECT count(*)::float8 FROM facts WHERE account_id=$1) AS facts,
         (SELECT max(m.created_at) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.account_id=$1) AS last`, [who(req)]);
    res.json({ mood: "curious", energy: "high", obsession: "", note: "", lastActive: row.last?.toISOString() ?? null, activeGoalsCount: 0, memoriesCount: row.facts });
  });
  app.get("/api/lukas/wartet", async (req, res) => { res.json({ gesamt: { meldungen: await jobs.news(who(req)), freigaben: 0 } }); });
  app.get(["/api/lukas/approvals", "/api/lukas/meldungen"], (_req, res) => { res.json([]); });
  app.get("/api/lukas/ki/zugaenge", async (req, res) => {
    // Whoever brought a key writes with its provider only.
    res.json({ zugaenge: recipients(config, await ownProvider(pool, config, who(req))), server: [] });
  });
  app.get("/api/lukas/limits", async (req, res) => {
    const account = who(req), { plan, session, week, month, searches, saving } = await standing(pool, account, config.grants), now = new Date(), own = await keys.of(account);
    const asked = new Date(String(req.query.since ?? "")).getTime(), day = 86_400_000;
    const since = new Date(asked > now.getTime() - 2 * day && asked <= now.getTime() ? asked : now.getTime() - day);
    const { rows: [spent] } = await pool.query<{ micros: number; fresh: number; cached: number; output: number }>(
      "SELECT coalesce(sum(micros),0)::float8 AS micros, coalesce(sum(input),0)::float8 AS fresh, coalesce(sum(cached),0)::float8 AS cached, coalesce(sum(output),0)::float8 AS output FROM charges WHERE account_id=$1 AND at>=$2", [account, since]);
    const input = spent.fresh + spent.cached;
    res.json({
      now: now.toISOString(), plan: own ? { name: say(req).ownPlan(OWN[own.provider].name), saving: false } : { name: plan.title, session, week, month, searches, saving }, credits: [],
      today: { usd: spent.micros / 1_000_000, tokens: input + spent.output, cachedPercent: input ? Math.round((spent.cached / input) * 1000) / 10 : null, unpriced: 0 },
      running: chats.running(account).map((turn) => ({ id: turn.id, source: turn.background ? "autonomie" : "chat", startedAt: turn.startedAt.toISOString(), model: turn.model ?? null, outputTokens: Math.round(turn.output), usd: turn.micros / 1_000_000 })),
    });
  });

  const stopState = async (account: string) => {
    const { rows: [row] } = await pool.query<{ stopped_at: Date | null; stop_reason: string }>("SELECT stopped_at, stop_reason FROM accounts WHERE id=$1", [account]);
    return { aktiv: !!row.stopped_at, grund: row.stop_reason, geaendertAt: row.stopped_at?.toISOString() ?? null };
  };
  // Each account can stop its own active conversion. No cloud attachment ID
  // is accepted here and the user never chooses a filesystem path.
  app.post("/api/media/export", limit(4, 10 * MINUTE, "media-export"), async (req, res) => {
    const account = who(req);
    return exportMedia(req, res, {
      stopped: async () => (await stopState(account)).aktiv,
      cleanupFailed: () => logger.warn("Cloud media export cleanup failed"),
    });
  });
  app.get("/api/lukas/notstopp", async (req, res) => { res.json(await stopState(who(req))); });
  app.post("/api/lukas/notstopp", async (req, res) => {
    const active = req.body?.aktiv === true;
    await pool.query("UPDATE accounts SET stopped_at=CASE WHEN $2 THEN now() END, stop_reason=$3 WHERE id=$1", [who(req), active, active ? String(req.body?.grund ?? "").slice(0, 300) : ""]);
    if (active) {
      await chats.endAll(who(req));
      await pool.query("UPDATE ide_runs SET cancelled=true WHERE account_id=$1 AND until_at>now()", [who(req)]);
    }
    res.json(await stopState(who(req)));
  });

  // --- Conversations ------------------------------------------------------------------------------
  const chat = "/api/anthropic/conversations";
  const conversationOf = async (req: Request, value: unknown) => {
    const id = positiveId(value);
    const found = id && (await pool.query<{ id: number; title: string; createdAt: Date }>("SELECT id, title, created_at AS \"createdAt\" FROM conversations WHERE id=$1 AND account_id=$2 AND lock_hash IS NULL", [id, who(req)])).rows[0];
    if (!found) throw missing(req);
    return found;
  };
  // Same operator-facing contract as Personal. A review can never grant a tool or enqueue work.
  app.get("/api/lukas/aktionen/offen",async(req,res)=>{
    if(!bearer(req))throw missing(req);
    const account=who(req);
    res.set("Cache-Control","no-store").json(await actionCenter(pool,account,await invites.isOwner(account)));
  });
  app.post("/api/lukas/aktionen/offen/:key",async(req,res)=>{
    if(!bearer(req))throw missing(req);
    const account=who(req);
    if(!await observeAction(pool,account,await invites.isOwner(account),req.params.key,req.body))throw new Declined(409,"Refresh action history");
    res.set("Cache-Control","no-store").json({id:req.params.key,outcome:req.body.outcome});
  });
  const reviews = "/api/lukas/aktionen/chat/:conversation";
  app.get(reviews, async (req, res) => {
    const { id } = await conversationOf(req, req.params.conversation);
    res.json(await chatReviews(pool, who(req), id));
  });
  app.post(reviews + "/:id", async (req, res) => {
    const { id } = await conversationOf(req, req.params.conversation);
    const action = positiveId(req.params.id);
    if (!action) throw missing(req);
    const receipt = await reviewAction(pool, who(req), id, action, req.body);
    if (!receipt) throw new Declined(receipt === null ? 409 : 400,
      language(req) === "de" ? "Bitte aktualisiere die Aktionskarte." : "Refresh the action card.");
    res.json(receipt);
  });
  app.get(chat, async (req, res) => {
    const { rows } = await pool.query<{ id: number; unread: boolean;active?:boolean }>(
      `SELECT c.id, c.title, EXISTS(SELECT 1 FROM active_chats r WHERE r.account_id=c.account_id AND r.conversation_id=c.id AND NOT cancelled) AS active, c.created_at AS "createdAt", coalesce(m.created_at, c.created_at) AS "updatedAt", coalesce(m.role='assistant' AND m.id>c.seen_message_id, false) AS unread, c.pinned
       FROM conversations c LEFT JOIN LATERAL (SELECT id, role, created_at FROM messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) m ON true
       WHERE c.account_id=$1 AND NOT c.archived AND c.lock_hash IS NULL ORDER BY c.pinned DESC, 4 DESC, c.id DESC LIMIT 500`, [who(req)]);
    res.json(rows.map(({active,...row}) => { const running = !!chats.turnOf(row.id)||!!active; return { ...row, running, unread: row.unread && !running }; }));
  });
  app.post(chat, async (req, res) => {
    const title = String(req.body?.title ?? "").replace(/\p{C}/gu, " ").trim().slice(0, 200) || "Chat";
    res.status(201).json((await pool.query("INSERT INTO conversations(account_id,title,seen_message_id) VALUES($1,$2,0) RETURNING id, title, created_at AS \"createdAt\"", [who(req), title])).rows[0]);
  });
  app.get(chat + "/:id", async (req, res) => {
    const conversation = await conversationOf(req, req.params.id), turn = chats.turnOf(conversation.id);
    const stored=turn?undefined:(await pool.query("SELECT created FROM active_chats WHERE account_id=$1 AND conversation_id=$2 AND NOT cancelled",[who(req),conversation.id])).rows[0];
    const messages = await pool.query(
      "SELECT id, conversation_id AS \"conversationId\", role, content, steps, tip, modell, created_at AS \"createdAt\" FROM (SELECT * FROM messages WHERE conversation_id=$1 ORDER BY id DESC LIMIT 1000) m ORDER BY id", [conversation.id]);
    await jobs.seen(who(req), conversation.id);
    const waiting = !turn && !!await chats.card(conversation.id, who(req));
    res.json({ ...conversation, messages: messages.rows, laeuft: !!turn || !!stored || waiting, ...(turn || stored ? { laeuftSeit: (turn?.startedAt??stored.created).toISOString() } : {}) });
  });
  /** Somebody has the chat in front of them. Never beyond what is there, so that the next answer is still new. */
  app.post(chat + "/:id/seen", async (req, res) => {
    const { id } = await conversationOf(req, req.params.id), upTo = req.body?.messageId === undefined ? 2147483647 : typeof req.body.messageId === "number" && positiveId(String(req.body.messageId));
    if (!upTo) throw missing(req);
    await pool.query("UPDATE conversations SET seen_message_id=greatest(seen_message_id, least((SELECT coalesce(max(id),0) FROM messages WHERE conversation_id=$1), $2::int)) WHERE id=$1", [id, upTo]);
    res.status(204).end();
  });
  // The same addresses as at the personal Lukas.
  app.put("/api/lukas/push", async (req, res) => { if (!await push.bind(req.body?.ticket, who(req))) throw missing(req); res.status(204).end(); });
  app.post("/api/lukas/push/follow", async (req, res) => {
    const { id } = await conversationOf(req, String(req.body?.conversation ?? ""));
    if (!await push.follow(req.body?.ticket, who(req), id)) throw missing(req);
    res.status(204).end();
  });
  app.delete(chat + "/:id", async (req, res) => {
    const { id } = await conversationOf(req, req.params.id);
    chats.stop(who(req), id);
    await pool.query("DELETE FROM conversations WHERE id=$1 AND account_id=$2 AND lock_hash IS NULL", [id, who(req)]);
    res.status(204).end();
  });
  app.post(chat + "/:id/messages", async (req, res) => {
    if (!await allowed(pool, config, who(req))) throw approvalRequired(req);
    const { id } = await conversationOf(req, req.params.id);
    const files = Array.isArray(req.body?.attachmentIds) ? req.body.attachmentIds.filter((n: unknown) => Number.isSafeInteger(n) && Number(n) > 0 && Number(n) <= 2147483647).slice(0, MAX_FILES) : [];
    const turn = String(req.headers["x-lukas-turn"] ?? "");
    let open = false;
    // What comes before the first line, for example "limit reached", is an ordinary error with a status.
    const waiting: unknown[] = [];
    const write = (event: unknown) => { if (!open) waiting.push(event); else if (!res.destroyed && !res.writableEnded) res.write("data: " + JSON.stringify(event) + "\n\n"); };
    const { finished } = await chats.ask({ replyPreview: req.headers["x-lukas-reply-preview"] === "1",
      account: who(req), conversation: id, text: typeof req.body?.content === "string" ? req.body.content : "", files,
      language: languageOf(req.body?.sprache ?? req.headers["accept-language"]), zone: zoneOf(req), asks: req.body?.frontier === true, figures: req.body?.grafiken === true, ...(/^[0-9a-f-]{36}$/i.test(turn) ? { turn: turn.toLowerCase() } : {}) }, write);
    res.set({ "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    open = true;
    for (const event of waiting) write(event);
    // Some networks cut a line on which nothing happens while a model thinks.
    const pulse = setInterval(() => { if (!res.destroyed && !res.writableEnded) res.write(": \n\n"); }, every);
    try { await finished; } finally { clearInterval(pulse); res.end(); }
  });
  app.post(chat + "/:id/stop", async (req, res) => {
    const { id } = await conversationOf(req, req.params.id), turn = String(req.headers["x-lukas-turn"] ?? "").toLowerCase();
    res.json({ gestoppt: await chats.stopPersisted(who(req), id, turn || undefined) });
  });
  app.post(chat + "/:id/add", async (req, res) => {
    const { id } = await conversationOf(req, req.params.id), key = String(req.body?.key ?? ""), text = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const say = texts(languageOf(req.body?.sprache ?? req.headers["accept-language"]));
    if (!/^[0-9a-f-]{36}$/i.test(key) || !text) throw new Declined(400, say.empty);
    if (!chats.add(who(req), id, { key, text, priority: req.body.priority === true }, req.body.turn)) throw new Declined(409, say.tooLate);
    res.status(202).json({ ok: true });
  });
  app.get(chat + "/:id/frontier", async (req, res) => { res.json({ karte: await chats.card((await conversationOf(req, req.params.id)).id, who(req)) }); });
  app.post(chat + "/:id/frontier", async (req, res) => {
    const { id } = await conversationOf(req, req.params.id), card = await chats.decide(id, String(req.body?.karte ?? ""), req.body?.erlauben === true, req.body?.modell, who(req));
    if (!card) throw missing(req);
    res.json({ karte: card });
  });
  app.post(chat + "/:id/messages/:message/feedback", async (req, res) => {
    const done = await pool.query(
      `UPDATE messages m SET rating=$4, note=$5 FROM conversations c WHERE m.id=$1 AND c.id=$2 AND m.conversation_id=c.id AND c.account_id=$3 AND c.lock_hash IS NULL AND m.role='assistant'`,
      [positiveId(req.params.message) ?? 0, positiveId(req.params.id) ?? 0, who(req), req.body?.gut === true, String(req.body?.notiz ?? "").slice(0, 2000)]);
    if (!done.rowCount) throw missing(req);
    res.json({ ok: true });
  });

  // --- Files ----------------------------------------------------------------------------------------
  app.get("/api/attachments/file/:id", async (req, res) => {
    const { rows: [file] } = await pool.query<LoadedFile>(`SELECT ${FILE_COLUMNS}, f.data FROM files f JOIN conversations c ON c.id=f.conversation_id WHERE f.id=$1 AND c.account_id=$2 AND c.lock_hash IS NULL`, [positiveId(req.params.id) ?? 0, who(req)]);
    if (!file) throw missing(req);
    res.set({ "Content-Type": file.mime_type, "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.filename).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16)) }).send(file.data);
  });
  app.delete("/api/attachments/file/:id", async (req, res) => {
    // Only what was not sent yet. A sent file goes with its conversation.
    const gone = await pool.query("DELETE FROM files f USING conversations c WHERE f.id=$1 AND c.id=f.conversation_id AND c.account_id=$2 AND c.lock_hash IS NULL AND f.message_id IS NULL", [positiveId(req.params.id) ?? 0, who(req)]);
    if (!gone.rowCount) throw missing(req);
    res.status(204).end();
  });
  app.get("/api/attachments/:conversation", async (req, res) => {
    const { id } = await conversationOf(req, req.params.conversation);
    res.json((await pool.query<StoredFile>(`SELECT ${FILE_COLUMNS} FROM files f WHERE f.conversation_id=$1 ORDER BY f.id`, [id])).rows.map(describe));
  });
  app.post("/api/attachments/:conversation", limit(60, 10 * MINUTE, "upload"), async (req, res) => {
    const { id } = await conversationOf(req, req.params.conversation), { plan } = await planOf(pool, who(req), config.grants);
    const tooBig = () => new Declined(413, say(req).filesTooBig(plan.messageFiles / 1024 / 1024));
    if (Number(req.headers["content-length"] ?? 0) > plan.messageFiles + 64 * 1024) throw tooBig();
    const upload = multer({ storage: multer.memoryStorage(), limits: { files: MAX_FILES, fileSize: plan.messageFiles, fields: 0 }, defParamCharset: "utf8" }).array("files", MAX_FILES);
    await new Promise<void>((resolve, reject) => upload(req, res, (error: unknown) => (error ? reject(error instanceof multer.MulterError ? tooBig() : new Declined(400, say(req).files)) : resolve())));
    const files = (req.files as Express.Multer.File[] | undefined) ?? [], size = files.reduce((sum, file) => sum + file.size, 0);
    if (size > plan.messageFiles) throw tooBig();
    const types = files.map((file) => readType(file.originalname, file.mimetype, file.buffer));
    if (!files.length || types.some((type) => !type)) throw new Declined(415, say(req).files);
    const stored = await inTransaction(pool, async db => {
      const account = who(req);
      await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[account]);
      if (!(await db.query("SELECT id FROM conversations WHERE id=$1 AND account_id=$2 AND lock_hash IS NULL FOR SHARE",[id,account])).rowCount) throw missing(req);
      const current = (await planOf(db,account,config.grants)).plan;
      if (size > current.messageFiles) throw tooBig();
      if (await chatStorage(db,account) + size > current.storage ||
          await usedStorage(db,account) + size > capacity(current).total) throw new Declined(507, say(req).storage);
      const result: StoredFile[] = [];
      for (const [index, file] of files.entries()) result.push((await db.query<StoredFile>(
      "INSERT INTO files(conversation_id,filename,mime_type,size_bytes,data) VALUES($1,$2,$3,$4,$5) RETURNING id,message_id,filename,mime_type,size_bytes,created_at",
      [id, file.originalname, types[index], file.size, file.buffer])).rows[0]);
      return result;
    });
    res.status(201).json(stored.map(describe));
  });

  app.use((req, _res, next) => next(missing(req)));
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof DelegationDenied) {
      res.status(403).json({ error: "Computer authorization unavailable", reason: "access" });
      return;
    }
    const status = error instanceof Declined || error instanceof Refused ? error.status : error instanceof NotFromApple ? 400 : error instanceof AlreadyUsed ? 409 : Number((error as { status?: unknown })?.status) || 500;
    const text = error instanceof Declined ? error.message : error instanceof Refused ? refusal(error, language(req)) : error instanceof NotFromApple ? say(req).purchase
      : error instanceof AlreadyUsed ? say(req).purchaseTaken : status < 500 ? say(req).empty : say(req).broken;
    // The route, never the address with its numbers and never what somebody wrote.
    if (status >= 500) logger.error({ err: String(error), route: req.route?.path, status }, "Cloud request failed");
    if (res.headersSent) return void res.end();
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: text, ...(error instanceof WorkspaceError ? { reason: error.reason } : {}) });
  });
  return app;
}
