// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { middlewaresAuthMessages as localizedCopy } from "../locales/de";
import type { Request, Response, NextFunction } from "express";
import { logger } from "../lib/logger";
import { sameToken } from "./safeguards";
import { opensAttachment } from "../lib/attachment-link";

/*
 * Bearer-Auth for the private API. Always stay open: /healthz Railways Healthcheck — otherwise the
 * platform kills the /public/* portfolio deployment widget, has its own rate limit /whatsapp/webhook
 * Meta can not send a Bearer token; the endpoint is secured by the HMAC signature check
 * (X-Hub-Signature-256) and the sender allowlist. /lukas/mcp/callback OAuth routing line from the
 * browser, After Operator has signed up with an MCP provider, for the same reason, does not carry a
 * token; secured by the one-time state parameter that we created at the start of the process and
 * deposited in the server row.
 */
function isOpenPath(path: string): boolean {
  return (
    path === "/healthz" ||
    path.startsWith("/public/") ||
    path === "/whatsapp/webhook" ||
    path === "/lukas/mcp/callback"
  );
}

let warnedAboutMissingToken = false;

export function lukasAuth(req: Request, res: Response, next: NextFunction): void {
  if (isOpenPath(req.path)) return void next();
  // One file, read only, for as long as its signed address from the private file list is valid.
  if (opensAttachment(req)) return void next();

  // .trim(): some provider UIs (e.g. Railways Variable Editor) have a line break in the value when
  // they are stored. For this access code, this is not a security problem, so we deliberately
  // tolerate edge whitespace instead of making users despair.
  const readToken = process.env.LUKAS_USAGE_READ_TOKEN?.trim();
  const auth = req.headers.authorization;
  const readProvided = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : undefined;
  const usageRead = ["/lukas/verbrauch", "/lukas/verbrauch/fallstudie"].includes(req.path) ||
    /^\/lukas\/verbrauch\/archiv\/usage-v2-\d{4}-\d{2}-\d{2}$/.test(req.path);
  if (req.method === "GET" && usageRead && readToken && sameToken(readProvided,readToken)) return void next();
  const token = process.env.LUKAS_API_TOKEN?.trim();

  if (!token) {
    /*
     * Without a token, everything was open here earlier — the Auth shut itself off in the absence of
     * configuration. Behind these routes are Operators Memories, Destinations, Diary, Adjacents and
     * Lukas' tools including shell and mail. A secret that was forgotten or lost when you moved it
     * would have put it all openly on the net without anything looking broken. It only opens when
     * someone explicitly relies on NODE_ENV on "development" — that's what the dev script of this
     * package does, no one else does. DO NOT consciously close the other way around ("close when
     * NODE_ENV=production"): then a platform that simply does not set this variable would have
     * opened everything again, and you would not have noticed it. A protective measure must not
     * depend on the fact that somewhere a variable is correct.
     */
    if (process.env.NODE_ENV !== "development") {
      if (!warnedAboutMissingToken) {
        warnedAboutMissingToken = true;
        logger.error(
          "LUKAS_API_TOKEN is missing — the private API remains closed. Set variable and re-deploy.",
        );
      }
      return void res
        .status(503)
        .json({ error: localizedCopy.lukasAuthPrivateApiNotConfiguredLukas });
    }
    return void next();
  }

  const header = req.headers.authorization;
  const provided = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
  if (!sameToken(provided, token)) {
    return void res.status(401).json({ error: "Unauthorized" });
  }
  next();
}
