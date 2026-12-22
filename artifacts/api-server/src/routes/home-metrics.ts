// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { rateLimit } from "express-rate-limit";
import { createHash, randomBytes } from "node:crypto";
import { Router, text, type RequestHandler, type Response } from "express";
import { InvalidReport, summarize, type Feed } from "@workspace/lukas-core/home-metrics";

type Store = { query(sql: string, args: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const isFeed = (name: unknown): name is Feed => name === "revenue" || name === "campaigns";
const csv = text({ type: "text/csv", limit: "512kb", inflate: false });
const upload: RequestHandler = (req, res, next) => {
  if (!req.is("text/csv")) return void res.sendStatus(415);
  csv(req, res, error => error ? res.sendStatus(400) : next());
};
function fail(res: Response, error: unknown) {
  if (error instanceof InvalidReport) res.status(422).json({ code: error.code, row: error.row });
  else res.sendStatus(503);
}

export function homeMetrics(store: Store) {
  const owner = Router();
  const incoming = Router();
  // One Personal owner per process. These caps also cover loopback requests.
  // Keep the unauthenticated feed separate from the owner's dashboard.
  const ownerLimit = rateLimit({ windowMs: 60_000, limit: 120, keyGenerator: () => "owner" });
  const feedLimit = rateLimit({ windowMs: 60_000, limit: 30, keyGenerator: () => "feed" });
  const requireOwner: RequestHandler = (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!process.env.LUKAS_API_TOKEN?.trim()) return void res.sendStatus(503);
    next();
  };

  // This router must be mounted behind lukasAuth. Never return the stored digest.
  owner.get("/lukas/home-metrics", ownerLimit, requireOwner, async (_req, res) => {
    try {
      const result = await store.query(
        'SELECT feed, snapshot, received_at AS "receivedAt", token_digest IS NOT NULL AS connected, source_time IS NOT NULL AS synced, revision FROM lukas_home_metrics WHERE feed IN ($1,$2)',
        ["revenue", "campaigns"]);
      res.json(Object.fromEntries(result.rows.map(row => [String(row.feed), row])));
    } catch (error) { fail(res, error); }
  });

  owner.post("/lukas/home-metrics/:feed/preview", ownerLimit, requireOwner, upload, (req, res) => {
    if (!isFeed(req.params.feed)) return void res.sendStatus(404);
    try { res.json(summarize(req.params.feed, req.body)); }
    catch (error) { fail(res, error); }
  });

  const change: RequestHandler = async (req, res) => {
    const { feed, action } = req.params;
    if (!isFeed(feed) || typeof action !== "string" ||
        !["connect", "disconnect", "clear", "import"].includes(action)) return void res.sendStatus(404);
    const revision = req.header("If-Match");
    if (!revision || !/^\d{1,9}$/.test(revision)) return void res.sendStatus(428);
    try {
      const token = action === "connect" ? "lkfeed_" + randomBytes(32).toString("hex") : null;
      const snapshot = action === "import" ? summarize(feed, req.body) : null;
      await store.query("INSERT INTO lukas_home_metrics(feed) VALUES ($1) ON CONFLICT DO NOTHING", [feed]);
      // Compare and swap. A prior preview cannot overwrite an intervening import or feed update.
      const assignments = action === "import" ? "snapshot=$3::jsonb, received_at=now(), source_time=NULL"
        : action === "clear" ? "snapshot=NULL, received_at=NULL, source_time=NULL"
        : "token_digest=$3, source_time=NULL";
      const args: unknown[] = [feed, Number(revision)];
      if (action !== "clear") args.push(snapshot ? JSON.stringify(snapshot) : token ? hash(token) : null);
      const guard = action === "disconnect" ? "IS NOT NULL" : "IS NULL";
      const changed = await store.query(
        "UPDATE lukas_home_metrics SET " + assignments +
        ", revision=revision+1 WHERE feed=$1 AND revision=$2 AND token_digest " + guard + " RETURNING revision", args);
      if (!changed.rows.length) return void res.sendStatus(409);
      res.json({ revision: changed.rows[0].revision, ...(token && { token }) });
    } catch (error) { fail(res, error); }
  };
  owner.post("/lukas/home-metrics/:feed/:action", ownerLimit, requireOwner, (req, res, next) =>
    req.params.action === "import" ? upload(req, res, next) : next(), change);

  // The only non-owner operation. Authenticate a write-only, single-feed key before parsing CSV.
  incoming.post("/home-feed/:feed", feedLimit, async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const { feed } = req.params;
    const token = /^Bearer (lkfeed_[0-9a-f]{64})$/.exec(req.header("Authorization") ?? "")?.[1];
    if (!isFeed(feed) || !token || !process.env.LUKAS_API_TOKEN?.trim()) return void res.sendStatus(401);
    const digest = hash(token);
    try {
      const found = await store.query("SELECT 1 FROM lukas_home_metrics WHERE feed=$1 AND token_digest=$2", [feed, digest]);
      if (!found.rows.length) return void res.sendStatus(401);
      const raw = req.header("X-Snapshot-Time") ?? "";
      const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:?\d\d)$/;
      const time = /^\d{13}$/.test(raw) ? Number(raw) : iso.test(raw) ? Date.parse(raw) : NaN;
      if (!Number.isSafeInteger(time) || Math.abs(Date.now() - time) > 300_000)
        return void res.sendStatus(400);
      res.locals.feed = feed;
      res.locals.snapshotTime = time;
      res.locals.digest = digest;
      next();
    } catch (error) { fail(res, error); }
  }, upload, async (req, res) => {
    const { feed, snapshotTime, digest } = res.locals;
    try {
      const snapshot = summarize(feed, req.body);
      const updated = await store.query(
        `UPDATE lukas_home_metrics SET snapshot=$1::jsonb, source_time=$2, received_at=now(), revision=revision+1
         WHERE feed=$3 AND token_digest=$4 AND (source_time IS NULL OR source_time < $2) RETURNING revision`,
        [JSON.stringify(snapshot), snapshotTime, feed, digest]);
      res.sendStatus(updated.rows.length ? 204 : 409);
    } catch (error) { fail(res, error); }
  });

  return { owner, incoming };
}
