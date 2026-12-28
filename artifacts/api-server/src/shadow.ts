// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";

import { classifyOutboundData } from "../../../lib/lukas-core/src/agent/outbound-data.mjs";
import { desktopPlan } from "./shadow-model";

type Session = {
  ai: boolean;
  used: Set<string>;
  task?: AbortController;
  controller: string;
  pairing?: string;
  device?: string;
  expires: number;
  deliver?: (cmd: string) => void;
};
const token = () => randomBytes(32).toString("hex");
export function shadowRelay(plan = desktopPlan) {
  let session: Session | undefined;
  return async (req: Request, res: Response) => {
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
    if (session && session.expires <= now) {
      session.task?.abort();
      session = undefined;
    }
    if (req.path.endsWith("/start")) {
      session?.task?.abort();
      session?.deliver?.("Stopp");
      session = {
        controller: token(),
        ai: req.body?.ai === true,
        used: new Set(),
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
      res.json({ key: s.device, ai: s.ai });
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
    if (req.path.endsWith("/plan") && s.ai && key === s.device) {
      const id = req.body?.id;
      if (
        typeof id !== "string" ||
        !/^[a-zA-Z0-9]{20,64}$/.test(id) ||
        typeof cmd !== "string" ||
        !cmd.trim() ||
        cmd.length > 500 ||
        /[\x00-\x1f]/.test(cmd) ||
        classifyOutboundData(cmd) !== "ordinary"
      ) {
        res.sendStatus(400);
        return;
      }
      if (s.task || s.used.has(id) || s.used.size >= 10) {
        res.sendStatus(409);
        return;
      }
      s.used.add(id);
      const task = new AbortController();
      s.task = task;
      const signal = AbortSignal.any([
        task.signal,
        AbortSignal.timeout(
          Math.max(1, Math.min(40000, s.expires - Date.now())),
        ),
      ]);
      res.once("close", () => task.abort());
      try {
        const result = await plan(cmd, signal);
        if (session !== s || signal.aborted || Date.now() >= s.expires)
          throw Error();
        res.json(result);
      } catch {
        if (!res.destroyed) res.sendStatus(503);
      } finally {
        if (s.task === task) delete s.task;
      }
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
        s.task?.abort();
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
