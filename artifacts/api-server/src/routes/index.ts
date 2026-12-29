// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router, type IRouter } from "express";
import { developmentRoute } from "./development";
import healthRouter from "./health";
import lukasRouter from "./lukas";
import replyCorrectionsRouter from "./reply-corrections";
import higgsfieldRouter from "./higgsfield";
import anthropicRouter from "./anthropic";
import tradesRouter from "./trades";
import publicRouter from "./public";
import publicBrainRouter from "./public-brain";
import mediaExportRouter from "./media-export";
import attachmentsRouter from "./attachments";
import whatsappRouter from "./whatsapp";
import approvalsRouter from "./approvals";
import proposalsRouter from "./proposals";
import mcpRouter from "./mcp";
import rueckrufRouter from "./callbacks";
import phoneRouter from "./phone";
import telefonAnfragenRouter from "./phone-enquiries";
import notstoppRouter from "./emergency-stop";
import plaeneRouter from "./plans";
import workBudgetRouter from "./work-budget";
import promptSuggestionsRouter from "./prompt-suggestions";
import browserViewRouter from "./browser-view";
import walletRouter from "./wallet";

import websiteAnalyticsRouter from "./website-analytics";
import einrichtungRouter from "./setup-wizard";

const router: IRouter = Router();

router.use(healthRouter);
router.get("/development", developmentRoute);
router.post("/development", developmentRoute);
router.get("/development/:id", developmentRoute);
router.post("/development/:id/cancel", developmentRoute);
router.post("/development/:id/accept", developmentRoute);
router.post("/development/:id/revise", developmentRoute);
router.post("/development/:id/discard", developmentRoute);
router.post("/development/:id/download", developmentRoute);
router.use(websiteAnalyticsRouter);
router.use(einrichtungRouter);
router.use(lukasRouter);
router.use(replyCorrectionsRouter);
router.use(higgsfieldRouter);
router.use(anthropicRouter);
router.use(tradesRouter);
router.use(publicRouter);
router.use(publicBrainRouter);
router.use(attachmentsRouter);
router.use(mediaExportRouter);
router.use(whatsappRouter);
router.use(approvalsRouter);
router.use(proposalsRouter);
router.use(mcpRouter);
router.use(telefonAnfragenRouter);
router.use(notstoppRouter);
router.use(plaeneRouter);
router.use(workBudgetRouter);
router.use(promptSuggestionsRouter);
router.use(browserViewRouter);
router.use(walletRouter);
router.use(rueckrufRouter);
router.use(phoneRouter);

export default router;
