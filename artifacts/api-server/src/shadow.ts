// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";

type Session = {
  controller: string;
  pairing?: string;
  device?: string;
  expires: number;
  deliver?: (cmd: string) => void;
};
const token = () => randomBytes(32).toString("hex");
export function shadowRelay() {
  let session: Session | undefined;
  return (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (
      !process.env.LUKAS_API_TOKEN?.trim() ||
      process.env.LUKAS_SHADOW !== "1"
    ) {
      res.sendStatus(404);
      return;
    }
    const now = Date.now();
    const { key, cmd } = req.body ?? {};
    if (session && session.expires <= now) session = undefined;
    if (req.path.endsWith("/start")) {
      session?.deliver?.("Stopp");
      session = {
        controller: token(),
        pairing: randomBytes(8).toString("hex"),
        expires: now + 90000,
      };
      res.json({ key: session.controller, code: session.pairing });
      return;
    }
    const s = session;
    if (!s || typeof key !== "string" || !key) {
      res.sendStatus(403);
      return;
    }
    if (req.path.endsWith("/claim") && key === s.pairing) {
      delete s.pairing;
      s.device = token();
      s.expires = now + 600000;
      res.json({ key: s.device });
      return;
    }
    if (req.path.endsWith("/wait") && key === s.device && !s.deliver) {
      const finish = (text: string) => {
        clearTimeout(timer);
        if (s.deliver === finish) delete s.deliver;
        if (!res.destroyed) res.json({ cmd: text, at: Date.now() });
      };
      const timer = setTimeout(
        () => finish(""),
        Math.min(16000, s.expires - now),
      );
      s.deliver = finish;
      res.once("close", () => {
        clearTimeout(timer);
        if (s.deliver === finish) delete s.deliver;
      });
      return;
    }
    if (key !== s.controller) {
      res.sendStatus(403);
      return;
    }
    if (req.path.endsWith("/status")) {
      res.json({ ready: !!s.deliver });
      return;
    }
    if (
      req.path.endsWith("/send") &&
      typeof cmd === "string" &&
      cmd.length <= 500
    ) {
      if (/^(lukas )?stop[p]?[.!?]?$/i.test(cmd)) {
        session = undefined;
        s.deliver?.("Stopp");
        res.json({ closed: true });
        return;
      }
      if (!s.deliver) {
        res.sendStatus(409);
        return;
      }
      s.deliver(cmd);
      res.json({ sent: true });
      return;
    }
    res.sendStatus(403);
  };
}
