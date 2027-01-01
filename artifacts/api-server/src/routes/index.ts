// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { sensitiveProfile } from "../lib/sensitive-profile";
import { moduleEnabled } from "../lib/modules";
import { Router, type IRouter, type RequestHandler } from "express";

import healthRouter from "./health";
import lukasRouter from "./lukas";
import replyCorrectionsRouter from "./reply-corrections";
import anthropicRouter from "./anthropic";
import attachmentsRouter from "./attachments";
import approvalsRouter from "./approvals";

import notstoppRouter from "./emergency-stop";
import plaeneRouter from "./plans";
import usageCardRouter from "./usage-card";
import goalsRouter from "./goals";
import workBudgetRouter from "./work-budget";
import promptSuggestionsRouter from "./prompt-suggestions";

import einrichtungRouter from "./setup-wizard";

function lazy(load: () => Promise<{default: IRouter}>): RequestHandler {
  let loaded: ReturnType<typeof load> | undefined;
  return (req,res,next) => {
    loaded ??= load().catch(error => { loaded = undefined; throw error; });
    void loaded.then(module => module.default(req, res, next)).catch(next);
  };
}
const router: IRouter = Router();

router.use(healthRouter);
if (moduleEnabled("development")) {
  const developmentRoute: RequestHandler = (req,res,next) => import("./development").then(m => m.developmentRoute(req,res)).catch(next);
router.get("/development", developmentRoute);
router.post("/development", developmentRoute);
router.get("/development/:id", developmentRoute);
router.post("/development/:id/cancel", developmentRoute);
router.post("/development/:id/accept", developmentRoute);
router.post("/development/:id/revise", developmentRoute);
router.post("/development/:id/discard", developmentRoute);
router.post("/development/:id/download", developmentRoute);
}
if (moduleEnabled("analytics")) {
  const handler = lazy(() => import("./website-analytics"));
  router.use(handler);
}
router.use(einrichtungRouter);
router.use(lukasRouter);
router.use(replyCorrectionsRouter);
if (moduleEnabled("media")) {
  const handler = lazy(() => import("./higgsfield"));
  router.use(handler);
}
router.use(anthropicRouter);
if (moduleEnabled("trading")) {
  const handler = lazy(() => import("./trades"));
  router.use(handler);
}
if (moduleEnabled("publicChat")) {
  const handler = lazy(() => import("./public"));
  router.use(handler);
}
if (moduleEnabled("publicChat")) {
  const handler = lazy(() => import("./public-brain"));
  router.use(handler);
}
router.use(attachmentsRouter);
if (moduleEnabled("media")) {
  const handler = lazy(() => import("./media-export"));
  router.use(handler);
}
if (moduleEnabled("whatsapp")) {
  const handler = lazy(() => import("./whatsapp"));
  router.use(handler);
}
router.use(approvalsRouter);
if (moduleEnabled("github")) {
  const handler = lazy(() => import("./proposals"));
  router.use(handler);
}
if (moduleEnabled("mcp")) {
  const handler = lazy(() => import("./mcp"));
  router.use(handler);
}
if (moduleEnabled("phone")) {
  const handler = lazy(() => import("./phone-enquiries"));
  router.use(handler);
}
router.use(notstoppRouter);
router.use(plaeneRouter);
router.use(goalsRouter);
router.use(workBudgetRouter);
router.use(usageCardRouter);
router.use(promptSuggestionsRouter);
if (moduleEnabled("browser")) {
  const handler = lazy(() => import("./browser-view"));
  router.use(handler);
}
if (moduleEnabled("web")) {
  const handler = lazy(() => import("./google-research"));
  router.use(handler);
}
if (sensitiveProfile !== "broker" && moduleEnabled("wallet")) {
  const handler = lazy(() => import("./wallet"));
  router.use(handler);
}
if (moduleEnabled("push")) {
  const handler = lazy(() => import("./push"));
  router.use(handler);
}
if (moduleEnabled("phone")) {
  const handler = lazy(() => import("./callbacks"));
  router.use(handler);
}
if (moduleEnabled("phone") || moduleEnabled("sms")) {
  const handler = lazy(() => import("./phone"));
  router.use(handler);
}

export default router;
