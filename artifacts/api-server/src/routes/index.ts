// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Router, type IRouter } from "express";
import { developmentRoute } from "./development";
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
import rueckrufRouter from "./rueckrufe";
import telefonRouter from "./telefon";
import telefonAnfragenRouter from "./telefon-anfragen";
import notstoppRouter from "./notstopp";
import plaeneRouter from "./plaene";

import websiteAnalyticsRouter from "./website-analytics";
import einrichtungRouter from "./einrichtung";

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
