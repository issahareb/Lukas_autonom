// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { libBrowserViewMessages as localizedCopy } from "../locales/de";
import { libBrowserViewMessages as english } from "../locales/en";
import { browserServiceCall, browserServiceConfigured } from "./browser-service";

/*
 * The operator watches Lukas in the browser and can take the wheel, for a sign-in, a code or a
 * captcha. Pictures and keystrokes travel between dashboard and browser service only. They never
 * enter a prompt, the history or a log.
 */
const session = z.string().trim().min(1).max(200);
const share = z.number().min(0).max(1);
export const watchInput = z.strictObject({ sitzung: session, stand: z.string().max(64).optional() });
export const takeoverInput = z.strictObject({ sitzung: session, an: z.boolean(), breite: z.number().min(200).max(4000).optional(), hoehe: z.number().min(200).max(4000).optional() });
export const controlInput = z.strictObject({
  sitzung: session, stand: z.string().max(64).optional(),
  eingaben: z.array(z.discriminatedUnion("art", [
    z.strictObject({ art: z.literal("klick"), x: share, y: share, doppelt: z.boolean().optional() }),
    z.strictObject({ art: z.literal("scroll"), x: share, y: share, dx: z.number(), dy: z.number() }),
    z.strictObject({ art: z.literal("text"), text: z.string().min(1).max(5000) }),
    z.strictObject({ art: z.literal("taste"), taste: z.string().max(20) }),
    z.strictObject({ art: z.literal("waehle"), index: z.number().int().min(0).max(300) }),
    z.strictObject({ art: z.literal("gehe"), url: z.string().trim().min(3).max(2000) }),
    z.strictObject({ art: z.enum(["neu", "zurueck"]) }),
    z.strictObject({ art: z.literal("wallet"), id: z.number().int().positive(), feld: z.string().regex(/^[A-Z][A-Z0-9_]{0,31}$/), code: z.string().max(200) }),
  ])).min(1).max(50),
});

export type BrowserView = {
  ok: boolean; offen?: boolean; abgelaufen?: boolean; fehler?: string; url?: string; titel?: string; bild?: string | null; stand?: string; gleich?: boolean;
  breite?: number; hoehe?: number; arbeitet?: boolean; uebernommen?: boolean;
  feld?: { art: string; name: string; geheim?: boolean; optionen?: string[]; gewaehlt?: number } | null;
};
export const browserView = (operation: "watch" | "takeover" | "control", input: unknown) => browserServiceCall<BrowserView>(operation, input);

/** An entry of the wallet becomes its value only here, on the way to the browser service. */
export async function resolveInput(input: z.infer<typeof controlInput>) {
  const { walletForField } = await import("./wallet");
  const inputs = [];
  for (const entry of input.eingaben) inputs.push(entry.art === "wallet" ? { art: "einsetzen", ...await walletForField(entry.id, entry.feld, entry.code) } : entry);
  return { ...input, eingaben: inputs };
}

const REASONS = ["anmeldung", "code", "captcha", "zahlung", "angaben"] as const;
const webAddress = (value: string) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol) && !new URL(value).username;
const handoverInput = z.object({ sitzung: session, grund: z.string().trim().min(3).max(300), art: z.enum(REASONS).default("angaben"),
  /** Where the browser opens when nothing is open yet. Only the person who takes over goes there. */
  seite: z.string().trim().max(2000).refine(webAddress).optional().catch(undefined) });

/** Lukas asks for a hand in his browser. The dashboard shows a card; nothing happens until someone takes over. */
export function requestHandover(input: unknown, conversationId?: number, byTelephone = false): string {
  const parsed = handoverInput.parse(input);
  if (byTelephone || !Number.isSafeInteger(conversationId) || conversationId! <= 0) throw new Error(localizedCopy.handoverNeedsDashboard);
  if (!browserServiceConfigured()) throw new Error(localizedCopy.handoverNeedsService);
  return JSON.stringify({ surface: "lukas-browser", id: randomUUID(), conversationId, ...parsed, hinweis: localizedCopy.handoverWait });
}

type ChatMessage = { role: string; content: string; steps?: unknown };
/** "Done in the browser" continues the task before it, with the same tools and the same routing. */
export function handoverRoutingText(history: ChatMessage[], content: string): string {
  if (content !== localizedCopy.handoverDone && content !== english.handoverDone) return content;
  const previous = history.slice(0, -1).filter(m => m.content !== localizedCopy.handoverDone && m.content !== english.handoverDone);
  const usedBrowser = previous.some(m => m.role === "assistant" && Array.isArray(m.steps) && m.steps.some(s => s?.tool === "browser_do" || s?.tool === "browser_uebergabe"));
  return (usedBrowser && previous.reverse().find(m => m.role === "user")?.content) || content;
}
