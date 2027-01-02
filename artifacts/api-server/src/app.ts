// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { sensitiveProfile } from "./lib/sensitive-profile";
import { moduleEnabled } from "./lib/modules";
import { modelImport } from "./model-import";
import { planJobs } from "./plan-jobs";
import { personalPlanHandler } from "./personal-plan";
import { shadowRelay } from "./shadow";
import { freePot } from "./free-pot";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import path from "path";
import fs from "fs";
import router from "./routes";


import { lukasAuth } from "./middlewares/auth";
import { marketplace } from "./plugins/runtime";
import { homeMetrics } from "./routes/home-metrics";
import { pool as metricsPool } from "@workspace/db";
import { corsRules, securityHeaders, apiThrottle } from "./middlewares/safeguards";
import { logger } from "./lib/logger";

const app: Express = express();

// X-Powered-By: Express in every answer is free information for anyone looking for goals. It's
// sucking at anyone but them.
app.disable("x-powered-by");

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
/*
 * Headers and origins before anything else went on. Here it said app.use(cors()) — any web page in
 * the world was allowed to access this API in a registered person's browser and read the answer. The
 * token caught it; the token was still open. The public part (/api/public/*, webhooks) remains
 * deliberately open, everything else is limited to your own host plus LUKAS_ALLOWED_ORIGINS —
 * details in middlewares/safeguards.ts.
 */
app.use(securityHeaders);
app.use(cors(corsRules));
app.use(apiThrottle);
// Authenticate both credentials before accepting any OAuth code or task body.
app.post("/api/personal-plan/:operation", lukasAuth, personalPlanHandler());
// Raw body recording: the WhatsApp webhook signature (HMAC-SHA256) is formed via the exact bytes –
// after JSON parsing it can no longer be reliably recalculated.
if (sensitiveProfile === "broker") {
  // The trusted owner proxy must intercept these paths before request parsing.
  app.use(["/api/lukas/wallet","/api/lukas/browser/eingabe"], (_req,res)=>{res.sendStatus(404);});
}
const jsonParser = express.json({
  verify: (req, _res, buf) => {
    (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
  },
});
/*
 * Large uploads (Lukas export, pasted reminders, company knowledge files) are read by the setup
 * router — HACK of registration. If the global parser were to accept 30 MB here, any unregistered
 * person could employ the server with it.
 */
const LARGER_BODY = /^\/api\/(?:free\/|lukas\/(?:sicherung\/import|erinnerungen\/|firmenwissen\/import))/;
app.use((req, res, next) => (LARGER_BODY.test(req.path) ? next() : jsonParser(req, res, next)));
app.use(express.urlencoded({ extended: false, verify: (req, _res, buf) => {
  (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
} }));

// widget.js changes frequently during active development — browsers must never serve it unasked from
// the cache, otherwise you will accidentally test an old version (which has already led to false
// error pictures).
app.use(["/widget.js", "/lukas-visits.js"], (req, res, next) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  next();
});

// Static files for other websites (widget.js, lukas-visits.js, embed-demo.html); __dirname comes from the esbuild banner and
// points to artifacts/api server/dist.
app.use(express.static(path.join(__dirname, "..", "public")));

// Meta must reach the WhatsApp webhook WITHOUT our private Bearer token, so it only mounts the
// WhatsApp router BEFORE the Lukas API Authentic. The POST remains protected by Metas X-Hub
// signature-256 + App Secret; the GET verification by WHATSAPP_VERIFY_TOKEN, so
// /api/whatsapp/webhook can no longer be intercepted by lukasAuth with "Unauthorized".
if (moduleEnabled("whatsapp")) app.use("/api", (req,res,next) => import("./routes/whatsapp").then(m=>m.default(req,res,next)).catch(next));

// For the same reason, the phone webhook: OpenAI calls him when he receives a call and cannot send a
// private bearer token, but instead, he is protected by the signed delivery — without a gullible
// signature, not even the call_id is read.
if (moduleEnabled("phone") || moduleEnabled("sms")) app.use("/api", (req,res,next) => import("./routes/phone").then(m=>m.phoneWebhookRouter(req,res,next)).catch(next));

// All other private API routes remain behind LUKAS_API_TOKEN.
const metrics = homeMetrics(metricsPool);
if (moduleEnabled("analytics")) app.use("/api", metrics.incoming);
if (moduleEnabled("mcp")) app.use("/api", marketplace.oauth);
const imports = modelImport();
app.post("/api/model-import/worker", imports);
app.post("/api/model-import/owner", lukasAuth, imports);
const subscriptions = planJobs();
app.post(["/api/plan/claim", "/api/plan/poll", "/api/plan/finish"], subscriptions);
app.post(["/api/plan/start", "/api/plan/status", "/api/plan/submit", "/api/plan/automatic", "/api/plan/dispatch", "/api/plan/cancel", "/api/plan/disconnect"], lukasAuth, subscriptions);
if (moduleEnabled("shadow")) {
const shadow = shadowRelay();
app.post(["/api/shadow/claim", "/api/shadow/wait", "/api/shadow/plan"], shadow);
app.post(["/api/shadow/start", "/api/shadow/status", "/api/shadow/send"], lukasAuth, shadow);
}
// Free tokens of OpenAI, with a key and a token of their own. Nothing private goes through this door.
app.use("/api", freePot(metricsPool));
app.use("/api", lukasAuth);
if (moduleEnabled("mcp")) app.use("/api", marketplace.owner);
if (moduleEnabled("analytics")) app.use("/api", metrics.owner);
app.use("/api", router);

// In deployment (railway, etc.), the API server also delivers the built dashboard (lukas-ui) — a
// service for API + UI + Widget. In dev operation, the UI continues to run via the Vite-Dev server
// (npm run dev:ui).
const uiDist = path.join(__dirname, "..", "..", "lukas-ui", "dist", "public");
if (fs.existsSync(path.join(uiDist, "index.html"))) {
  /*
   * index.html must NEVER come out of the cache. Vite hasht the built JS/CSS files by content (e.g.
   * index-a1b2c3.js) — so they are allowed to be cached indefinitely, a new build has a new filename
   * anyway. index.html itself does NOT carry a hash in the name, and references exactly these file
   * names. If a browser caves index.html, it permanently points to the old, retired JS files — a new
   * deploy doesn’t change that because the page never requests the new build. This is exactly what
   * led to a new dashboard tab not showing up on a mobile device, even though the deploy was long
   * through.
   */
  app.use(
    express.static(uiDist, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith("index.html") || filePath.endsWith("licenses.txt")) {
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        } else {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    }),
  );
  // SPA fallback: Client routes (/chat, /goals, ...) provide index.html
  app.get(/^\/(?!api\/).*/, (req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.sendFile(path.join(uiDist, "index.html"));
  });
  logger.info({ uiDist }, "Dashboard UI is shipped");
} else {
  logger.info("Dashboard UI not built (npm run build:ui) — API + Widget only");
}

export default app;
