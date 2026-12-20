// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router, type IRouter } from "express";
import healthRouter from "./health";
import lukasRouter from "./lukas";
import higgsfieldRouter from "./higgsfield";
import anthropicRouter from "./anthropic";
import tradesRouter from "./trades";
import publicRouter from "./public";
import publicBrainRouter from "./public-brain";
import attachmentsRouter from "./attachments";
import whatsappRouter from "./whatsapp";
import approvalsRouter from "./approvals";
import proposalsRouter from "./proposals";
import mcpRouter from "./mcp";
import rueckrufRouter from "./callbacks";
import telefonRouter from "./phone";
import telefonAnfragenRouter from "./phone-enquiries";
import notstoppRouter from "./emergency-stop";
import plaeneRouter from "./plans";

import websiteAnalyticsRouter from "./website-analytics";
import einrichtungRouter from "./setup-wizard";

const router: IRouter = Router();

router.use(healthRouter);
router.use(websiteAnalyticsRouter);
router.use(einrichtungRouter);
router.use(lukasRouter);
router.use(higgsfieldRouter);
router.use(anthropicRouter);
router.use(tradesRouter);
router.use(publicRouter);
router.use(publicBrainRouter);
router.use(attachmentsRouter);
router.use(whatsappRouter);
router.use(approvalsRouter);
router.use(proposalsRouter);
router.use(mcpRouter);
router.use(telefonAnfragenRouter);
router.use(notstoppRouter);
router.use(plaeneRouter);
router.use(rueckrufRouter);
router.use(telefonRouter);

export default router;
