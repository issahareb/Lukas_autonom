// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { walletRpc } from "./wallet-rpc";
import { needsWalletStamp } from "./wallet-scope";
import { sensitiveProfile } from "./sensitive-profile";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { moduleEnabled } from "./modules";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { notePage,ordinaryWork,onlyLooks } from "./browser-plan";
import { ambiguousFirstTarget, completedBrowserPlan, hasApplicationQuestion } from "./browser-receipt";
import { operatePage, type Step } from "./browser";
import { browserServiceConfigured } from "./browser-service";
import { recordImage, screenshotAllowed } from "./image-storage";
import { accessFor } from "./credentials";
import { browsePage } from "./web-reader";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "browser_do": {
      if (sensitiveProfile === "broker" && needsWalletStamp(name,input)) {
        if (!ctx.walletGrant || !moduleEnabled("wallet")) return JSON.stringify({status:"blocked"});
        try { return await walletRpc({op:"operate",input,grant:ctx.walletGrant},ctx.signal); }
        catch { return JSON.stringify({status:"unklar",detail:"Wallet unavailable. Review before retrying."}); }
      }
      const session = String(input.sitzung ?? "standard");
      const steps = Array.isArray(input.schritte) ? (input.schritte as Step[]) : [];

      /*
       * The login data for this session. They come out of the safe (or, as a backstop, from the
       * surrounding area) and go straight into the container — Lukas never sees them, and what he
       * doesn't know can't elicit a foreign website from him.
       */
      const access: Record<string,string> = sensitiveProfile === "legacy" ? await accessFor(session) : {};
      const { walletForPlan, WalletError } = await import("./wallet");
      let fromWallet: Awaited<ReturnType<typeof walletForPlan>>;
      try { fromWallet = sensitiveProfile === "legacy" && moduleEnabled("wallet") ? await walletForPlan(input, ctx.walletVersion ?? null) : {}; }
      catch (err) { if (err instanceof WalletError) return JSON.stringify({ status: "blocked", reason: err.message }); throw err; }
      // Only the browser service checks website and amount while typing. Another path must not get the values.
      if (Object.keys(fromWallet).length && !browserServiceConfigured()) return JSON.stringify({ status: "blocked", reason: localizedCopy.walletNeedsBrowser });
      // Reserved wallet fields must never fall back to a session-only credential.
      for (const name of Object.keys(access)) if (/^(?:KARTE_|ADRESSE_)/.test(name) ||
        ((name === "BENUTZER" || name === "PASSWORT") && ctx.walletVersion)) delete access[name];
      for (const name of Object.keys(fromWallet)) delete access[name];

      /*
       * If a placeholder is missing, the plan is NOT executed, otherwise the browser will type the
       * curly brackets into the login form — this is a failed attempt, and after five of them the
       * account is blocked. An honest "that's missing" is cheaper than a blocked access, which
       * operator then has to open by hand.
       */
      const used = [...JSON.stringify(steps).matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)].map(
        (m) => m[1],
      );
      const missingValue = [...new Set(used)].filter((f) => !(f in access) && !(f in fromWallet));
      if (missingValue.length > 0) {
        const present = Object.keys(access).sort();
        return (
          localizedCopy.runToolImplementationSessionMissing(`${session}`, `${missingValue.map((f) => `{{${f}}}`).join(", ")}`) +
          (present.length
            ? localizedCopy.runToolImplementationNow(`${present.map((f) => `{{${f}}}`).join(", ")}`)
            : localizedCopy.runToolImplementationThereHasBeenNothingThere) +
          localizedCopy.runToolImplementationBetreiberSetsUpDashboardUnder +
          localizedCopy.runToolImplementationJustPutPlaceholdersTellHim
        );
      }

      const e = await operatePage(session, steps, ctx.browserGuard ? undefined : access, fromWallet, ctx.browserGuard);
      notePage(ctx.conversationId, session, e?.url);
      if (e?.humanCheck) {
        ctx.onHumanCheck?.(session);
        const acted = e.schritte?.some(s => !["oeffne","warte","scrolle"].includes(s.art));
        return JSON.stringify({status:acted ? "unklar" : "blocked", reason:"human_verification",
          detail:"Site verification required. Stop. Never retry, transfer control or attempt the challenge."});
      }
      if (e?.uebernommen) return JSON.stringify({ status: "blocked", reason: localizedCopy.operatorHasBrowser });
      // A transport failure can arrive after a submit. Keep the reservation
      // uncertain until reconciled rather than making the plan retryable.
      if (!e || e.fehler) return JSON.stringify({
        status: "unklar",
        detail: localizedCopy.runToolImplementationSiteCouldNotUsed(e?.fehler || "Browserantwort fehlt."),
      });
      const complete = completedBrowserPlan(steps, e);
      ctx.onFormQuestion?.(complete && hasApplicationQuestion(e.felder));
      if (Object.keys(fromWallet).some(name => name.startsWith("KARTE_"))) {
        return JSON.stringify({ status: "unklar", prefillComplete: complete, detail: localizedCopy.walletReviewRequired });
      }

      /*
       * The screenshot in the shelf — the loop makes it a picture message. Even with a BREAKDOWN
       * plan: just then the image is the most valuable thing it has. "Button not found" plus an
       * image with a cookie banner across the page is a diagnosis; "Button is not found" alone is
       * guessing.
       */
      const imageAllowed = screenshotAllowed(e.url);
      if (e.bild && imageAllowed) recordImage(ctx.conversationId, localizedCopy.runToolImplementationScreenPhoto(`${e.url ?? session}`), e.bild, "image/jpeg", "browser");

      const log = (Array.isArray(e.schritte) ? e.schritte.filter(Boolean) : [])
        .map((s) => `${s.ok ? "✓" : "✗"} ${s.nummer}. ${s.art}: ${s.info}`)
        .join("\n");
      const fields = Array.isArray(e.felder) && e.felder.length
        ? localizedCopy.fieldsRunToolOperatedPage(`${e.felder.slice(0, 30).join("\n")}`)
        : "";

      const detail = (
        (complete || e.einzeln ? "" : "Fehler: Ablauf unvollständig oder widersprüchlich. Zustand prüfen, keine automatische Wiederholung.\n") +
        localizedCopy.runToolImplementationNow2(complete ? localizedCopy.stepsComplete : "Abgebrochen", `${e.titel ?? ""}`, `${e.url ?? "?"}`) +
        "Vor einer Erfolgsmeldung die tatsächliche Wirkung anhand des Seitenzustands prüfen.\n" +
        `${log}${fields}\n\nSeiteninhalt:\n${typeof e.text === "string" ? e.text.slice(0, 6000) : ""}`
        + (e.bild && !imageAllowed ? localizedCopy.runToolImplementationNoScreenshotModelTurnedOff : "")
      );
      if (browserServiceConfigured() && ambiguousFirstTarget(steps, e)) {
        ctx.onAmbiguousTarget?.();
        return JSON.stringify({ status: "failed", reason: "ambiguous_target", detail });
      }
      // Nothing is uncertain when the browser stopped before a step that needs its own yes.
      if (!complete && e.einzeln === true && ctx.browserGuard) return JSON.stringify({ status: "blocked", reason: localizedCopy.browserStepAlone, detail });
      const consequential=!onlyLooks(input) && !ordinaryWork(input) && !ctx.browserGuard;
      return complete && !consequential ? detail : JSON.stringify({
        status:"unklar",traceComplete:complete,detail,
        reason:complete?"Browser input recorded. Verify the target before repeating.":"Incomplete browser trace."
      });
    }
    case "browser_uebergabe": {
      if (input.art==="captcha" || /captcha|turnstile|cloudflare|sicherheitsabfrage|human verification/i.test(String(input.grund)))
        return JSON.stringify({status:"blocked",reason:"human_verification",detail:"Stop. No transfer or retry."});
      const { requestHandover } = await import("./browser-view");
      return requestHandover(input, ctx.conversationId, ctx.telefonOwnerContactId !== undefined);
    }
    case "browse_page":
      return await browsePage(
        String(input.url),
        typeof input.offset === "number" ? input.offset : 0,
        typeof input.scrolls === "number" ? input.scrolls : 12,
        ctx.observeWeb,
      );
    default: throw Error("Unregistered module action");
  }
}
