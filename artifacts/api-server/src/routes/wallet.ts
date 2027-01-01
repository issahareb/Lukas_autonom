// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { profileBlocks, sensitiveProfile } from "../lib/sensitive-profile";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { routesWalletMessages as localizedCopy } from "../locales/de";
import { browserServiceConfigured } from "../lib/browser-service";
import { logger } from "../lib/logger";
import { vaultReady } from "../lib/vault";
import { changeWallet, deleteWallet, listWallet, revealWallet, saveWallet, setWalletCode, WalletError, walletCodeSet } from "../lib/wallet";

// Mounted behind lukasAuth, for the person at the dashboard. Lukas has no tool that leads here.
const router = Router();
const code = z.string().max(200);
const newCode = z.strictObject({ neu: z.string().min(6).max(200), alt: code.optional(), schluessel: z.string().max(500).optional() });
const change = z.strictObject({ code, eintrag: z.record(z.string(), z.unknown()) });

const answer = (work: RequestHandler): RequestHandler => async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (sensitiveProfile === "broker" || profileBlocks("wallet")) return void res.status(403).json({ error: localizedCopy.disabled });
  try { await work(req, res, next); }
  catch (err) {
    if (err instanceof WalletError) return void res.status(err.status).json({ error: err.message });
    // A database error can repeat the row. Only its kind goes into the log.
    logger.error({ art: err instanceof Error ? err.name : "unknown" }, "Wallet request failed");
    res.status(503).json({ error: localizedCopy.unavailable });
  }
};
const idOf = (raw: unknown) => { const id = Number(raw); if (!Number.isSafeInteger(id) || id < 1) throw new WalletError(localizedCopy.invalid); return id; };
const read = <T>(schema: z.ZodType<T>, body: unknown): T => { const parsed = schema.safeParse(body); if (!parsed.success) throw new WalletError(localizedCopy.invalid); return parsed.data; };

router.get("/lukas/wallet", answer(async (_req, res) => {
  res.json({ bereit: vaultReady(), code: await walletCodeSet(), browser: sensitiveProfile === "legacy" && browserServiceConfigured(), eintraege: await listWallet() });
}));
router.post("/lukas/wallet", answer(async (req, res) => { res.status(201).json(await saveWallet(req.body)); }));
router.put("/lukas/wallet/code", answer(async (req, res) => {
  const body = newCode.safeParse(req.body);
  if (!body.success) throw new WalletError(localizedCopy.codeShort);
  await setWalletCode(body.data); res.status(204).end();
}));
router.put("/lukas/wallet/:id", answer(async (req, res) => { const body = read(change, req.body); res.json(await changeWallet(idOf(req.params.id), body.eintrag, body.code)); }));
router.post("/lukas/wallet/:id/zeigen", answer(async (req, res) => { res.json({ werte: await revealWallet(idOf(req.params.id), read(z.strictObject({ code }), req.body).code) }); }));
router.delete("/lukas/wallet/:id", answer(async (req, res) => { await deleteWallet(idOf(req.params.id)); res.status(204).end(); }));

export default router;
