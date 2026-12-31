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
import phoneRouter from "./phone";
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
if (moduleEnabled("analytics")) router.use(lazy(() => import("./website-analytics")));
router.use(einrichtungRouter);
router.use(lukasRouter);
router.use(replyCorrectionsRouter);
if (moduleEnabled("media")) router.use(lazy(() => import("./higgsfield")));
router.use(anthropicRouter);
if (moduleEnabled("trading")) router.use(lazy(() => import("./trades")));
if (moduleEnabled("publicChat")) router.use(lazy(() => import("./public")));
if (moduleEnabled("publicChat")) router.use(lazy(() => import("./public-brain")));
router.use(attachmentsRouter);
if (moduleEnabled("media")) router.use(lazy(() => import("./media-export")));
if (moduleEnabled("whatsapp")) router.use(lazy(() => import("./whatsapp")));
router.use(approvalsRouter);
if (moduleEnabled("github")) router.use(lazy(() => import("./proposals")));
if (moduleEnabled("mcp")) router.use(lazy(() => import("./mcp")));
if (moduleEnabled("phone")) router.use(lazy(() => import("./phone-enquiries")));
router.use(notstoppRouter);
router.use(plaeneRouter);
router.use(goalsRouter);
router.use(workBudgetRouter);
router.use(usageCardRouter);
router.use(promptSuggestionsRouter);
if (moduleEnabled("browser")) router.use(lazy(() => import("./browser-view")));
if (moduleEnabled("web")) router.use(lazy(() => import("./google-research")));
if (sensitiveProfile !== "broker" && moduleEnabled("wallet")) router.use(lazy(() => import("./wallet")));
if (moduleEnabled("push")) router.use(lazy(() => import("./push")));
if (moduleEnabled("phone")) router.use(lazy(() => import("./callbacks")));
if (moduleEnabled("phone") || moduleEnabled("sms")) router.use(phoneRouter);

export default router;
