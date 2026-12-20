// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";

/*
 * Basic protection for the private API: who is allowed to call it from the browser, how often, and
 * with which headers the server responds. Before that, there was a blank app.use(cors()) — so: every
 * website in the world was allowed to make requests to this API in the browser of a registered
 * person and read the answer. The Bearer token has caught this so far: without it, nothing comes
 * through. But a dorm that's closed only because there's a lock behind it, you should still close.
 * What's NOT here, and why: -- The content security policy was NOT here first, out of concern for
 * nonce pipelines. When checking the built dashboard, the concern was unfounded: Vite generates
 * exactly one <script src=...>, no inline script and no <style> tag. `script-src 'self'' is enough –
 * and that is the direction that matters, because the localStorage is the access token. A script
 * that is introduced is the only realistic way to read it. - No cross-origin opener policy. MCP
 * login runs through a browser window to a third party provider and back; COOP can cut off just that
 * route.
 */

/*
 * Two access codes compare without revealing how far someone has come. `a !== b` breaks off at the
 * first false sign. Over many trials, sign by sign can be reconstructed from a token. Practically,
 * this is hard to do over the Internet — but it costs three lines to get it right, and this token
 * opens Daechtnis, GitHub and infrastructure.
 */
export function gleicherToken(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const einA = Buffer.from(a, "utf8");
  const einB = Buffer.from(b, "utf8");
  // Match lengths first: timingSafeEqual throws at unequal length, and one exception throws the
  // length the same way.
  if (einA.length !== einB.length) {
    // Nevertheless, compare so that the duration does not depend on the length.
    timingSafeEqual(einA, einA);
    return false;
  }
  return timingSafeEqual(einA, einB);
}

/** The real address behind Railways Proxy – otherwise everything counts on an IP. */
export function klientIp(req: Request): string {
  const weitergeleitet = req.headers["x-forwarded-for"];
  const erste = Array.isArray(weitergeleitet)
    ? weitergeleitet[0]
    : weitergeleitet?.split(",")[0];
  return erste?.trim() || req.ip || "?";
}

const istSchleife = (ip: string) =>
  ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";

/*
 * The public part remains open to any origin: the widget sits on Operators portfolio, and that's
 * where it's right. It's protected elsewhere — its own host list and its own narrower limit in
 * public.ts.
 */
const istOeffentlich = (pfad: string) =>
  pfad.startsWith("/api/public/") ||
  pfad === "/api/whatsapp/webhook" ||
  pfad === "/api/telefon/eingehend" ||
  pfad === "/api/sms/eingehend" ||
  pfad === "/healthz";

const istApi = (pfad: string) => pfad.startsWith("/api/");

function eigeneHosts(req: Request): string[] {
  const host = req.headers.host?.split(":")[0];
  return host ? [host] : [];
}

function erlaubteListe(): string[] {
  return (process.env.LUKAS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((eintrag) => {
      // Both "https://foo.de" and "foo.com" should work - otherwise it will fail on a forgotten
      // scheme.
      try {
        return new URL(eintrag).hostname;
      } catch {
        return eintrag.replace(/^https?:\/\//, "").split("/")[0];
      }
    });
}

/**
 * Can this origin read the private API in the browser? No origin header means no browser
 * cross-origin — a server call, curl, or the same page. That's allowed; it's secured by the token.
 */
export function herkunftErlaubt(req: Request, herkunft: string | undefined): boolean {
  if (!istApi(req.path) || istOeffentlich(req.path)) return true;
  if (!herkunft) return true;

  let host: string;
  try {
    host = new URL(herkunft).hostname;
  } catch {
    return false;
  }

  if (eigeneHosts(req).includes(host)) return true;
  if (erlaubteListe().includes(host)) return true;
  // In development operation, the surface runs on its own port.
  if (process.env.NODE_ENV === "development" && (host === "localhost" || host === "127.0.0.1")) {
    return true;
  }
  return false;
}

/**
 * Consciously, the library, and not its own headers: answering the pre-request (OPTIONS) correctly
 * has more pitfalls than it looks.
 */
export function korsRegeln(
  req: Request,
  callback: (fehler: Error | null, optionen: { origin: boolean; credentials: boolean }) => void,
): void {
  callback(null, {
    origin: herkunftErlaubt(req, req.headers.origin),
    credentials: false,
  });
}

/*
 * The rules in detail — each one stands for something that the dashboard really does. If you delete
 * something here, you can switch off a function: connect-src api.openai.com: the voice channel
 * connects DIRECTly to OpenAI (WebRTC), so that the conversation is not redirected via our server.
 * Without this line, it remains mute. img-src https: — hanging and finished media come from foreign
 * addresses (Higgsfield, mail hanging). style-srC 'unsafe-inline': components set styles for
 * runtime. Styles are not a way to get to the token; scripts are. worker-src blob: — Vite and
 * three.js start Worker from Blobs.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.openai.com https://*.openai.com wss://*.openai.com blob:",
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join("; ");

/*
 * The widget and its demo page are left out: they are embedded in foreign sites, and there the
 * foreign side's CSP applies anyway.
 */
const ohneCsp = (pfad: string) => pfad === "/widget.js" || pfad.startsWith("/embed-demo");

export function sicherheitsKopfzeilen(req: Request, res: Response, next: NextFunction): void {
  /*
   * LUKAS_CSP=off turns it off, LUKAS-CSP=report only reports instead of blocking. Report mode is
   * the honest way to introduce a CSP: if something breaks, you see it in the browser console,
   * instead of the dashboard remaining white.
   */
  const modus = (process.env.LUKAS_CSP ?? "an").trim().toLowerCase();
  if (modus !== "off" && !ohneCsp(req.path)) {
    res.setHeader(
      modus === "report" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy",
      // Safari does not consistently match a WebSocket against connect-src self.
      // Allow only this response's validated host, never a scheme-wide wildcard.
      /^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(req.headers.host ?? "")
        ? CSP.replace("connect-src 'self'", `connect-src 'self' wss://${req.headers.host}${req.secure || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https" ? "" : ` ws://${req.headers.host}`}`)
        : CSP,
    );
  }

  // No guessing on the content type: prevents an uploaded text from running as a script just because
  // it looks like it.
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // The dashboard does not belong in any foreign window.
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  /*
   * Microphone MUST be allowed — it's the voice channel on it. That's why this line is here, not in
   * a ready-made header library: its default value turns it off, and you don't notice it until the
   * conversation is muted.
   */
  res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)");

  const ueberHttps =
    req.secure || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https";
  if (ueberHttps) {
    res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  }
  next();
}

type Eimer = { anzahl: number; zuruecksetzenUm: number };
const eimer = new Map<string, Eimer>();

/** Only for the test: empty the number. */
export function drosselZuruecksetzen(): void {
  eimer.clear();
}

/*
 * A limit for the private API. This is not about a determined attacker — he's blowing the token.
 * It's about what's actually happening: a loop in the dashboard, a hanging script, a crazy re-try.
 * Without a cover, this kind of thing goes through to the bill. Big set: the dashboard queries
 * several lists every half minute, and a long chat response is ONE request that stays open for
 * minutes — so it counts only once.
 */
export function apiDrossel(req: Request, res: Response, next: NextFunction): void {
  if (!istApi(req.path) || istOeffentlich(req.path)) return void next();

  const ip = klientIp(req);
  // Lukas himself calls over the loop, not the net. Locking himself out would be the most dumb way
  // to get to a limit.
  if (istSchleife(ip)) return void next();

  const grenze = Number(process.env.LUKAS_RATE_LIMIT ?? 240);
  if (!Number.isFinite(grenze) || grenze <= 0) return void next();

  const fenster = 60_000;
  const jetzt = Date.now();
  const vorhanden = eimer.get(ip);

  if (!vorhanden || vorhanden.zuruecksetzenUm <= jetzt) {
    // Clean up as long as it is cheap: otherwise the table will continue to change with each new
    // address, even if there is no one left.
    if (eimer.size > 5000) {
      for (const [schluessel, wert] of eimer) {
        if (wert.zuruecksetzenUm <= jetzt) eimer.delete(schluessel);
      }
    }
    eimer.set(ip, { anzahl: 1, zuruecksetzenUm: jetzt + fenster });
    return void next();
  }

  vorhanden.anzahl++;
  if (vorhanden.anzahl > grenze) {
    const sekunden = Math.max(1, Math.ceil((vorhanden.zuruecksetzenUm - jetzt) / 1000));
    res.setHeader("Retry-After", String(sekunden));
    res.status(429).json({ error: "Zu viele Anfragen — kurz durchatmen.", retryAfter: sekunden });
    return;
  }
  next();
}
