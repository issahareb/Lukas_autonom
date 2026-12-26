// SPDX-FileCopyrightText: 2026 Issa Hareb
// SPDX-License-Identifier: AGPL-3.0-only
import { randomInt } from "node:crypto";

export type VoiceCard = { id: number; tool: string; input: Record<string, unknown> };
export type VoiceContext = {
  scope: string;
  offer?: (card: VoiceCard) => void;
  redeem?: number;
};
export type Challenge = { card: VoiceCard; code: string; review: string; expires: number };


export function voiceChallenge(cards: VoiceCard[]): Challenge | undefined {
  if (cards.length !== 1) return;
  const card = cards[0];
  const {tool, input: a} = card;
  const keys = Object.keys(a);
  const fields = (...names: string[]) => keys.length === names.length && names.every(k => Object.hasOwn(a,k));
  const phone = (v: unknown) => typeof v === "string" && /^\+[1-9]\d{6,14}$/.test(v.replaceAll(" ",""));
  // No hidden arguments, recipient lists, named targets, markup or invisible controls.
  if (!Object.entries(a).every(([key,v]) => typeof v === "string" && v.trim() &&
    !/[\p{C}<>]/u.test(key === "body" || key === "text" ? v.replace(/\r?\n/g," ") : v) ||
    typeof v === "number" && Number.isSafeInteger(v))) return;
  let detail: string;
  if (tool === "ruf_an" && fields("nummer","anlass") && phone(a.nummer) && typeof a.anlass === "string")
    detail = "Anruf an " + a.nummer + ". Anlass " + a.anlass;
  else if (tool === "send_sms" && fields("an","text") && phone(a.an) && typeof a.text === "string")
    detail = "SMS an " + a.an + ". Text " + a.text;
  else if (tool === "email_send" && fields("to","subject","body") && typeof a.to === "string" &&
    /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(a.to) && typeof a.subject === "string" && typeof a.body === "string")
    detail = "E-Mail an " + a.to + ". Betreff " + a.subject + ". Text " + a.body;
  else if (tool === "plane_rueckruf" && fields("nummer","anlass","in_minuten") && phone(a.nummer) &&
      typeof a.anlass === "string" && typeof a.in_minuten === "number" && a.in_minuten >= 1 && a.in_minuten <= 43200)
    detail = "Rückruf an " + a.nummer + " in " + a.in_minuten + " Minuten. Anlass " + a.anlass;
  else return;
  if (detail.length > 420) return;
  detail = detail.replace(/\r?\n/g," ").replace(/[.]$/,"");
  const code = String(randomInt(1000,10000));
  const review = detail + ". Zur Bestätigung sag Freigabe und dann den Code. Dein Code ist " + code.split("").join(" ");
  return { card: structuredClone(card), code, review, expires: Date.now() + 90000 };
}

type Fragment = { role: "user" | "assistant"; text: string; startMs: number; endMs: number };
export function confirmsVoice(c: Challenge, rows: Fragment[]): boolean {
  if (Date.now() >= c.expires) return false;
  const first = rows.findIndex(r=>r.role === "user");
  if (first < 1 || rows.slice(first).some(r=>r.role !== "user")) return false;
  const spoken = rows.slice(0,first);
  const reply = rows.slice(first);
  if (rows.some(r=>r.endMs < r.startMs) || Math.max(...spoken.map(r=>r.endMs)) > Math.min(...reply.map(r=>r.startMs))) return false;
  const join = (list: Fragment[]) => list.map(r=>r.text).join("").trim().normalize("NFC");
  const normalize = (s:string) => s.replace(/(?<=\d)\s+(?=\d)/g,"").replace(/\s+/g," ").replace(/[.!]$/,"");

  const words = ["null","eins","zwei","drei","vier","fünf","sechs","sieben","acht","neun"];
  const digits = (s:string) => s.replace(/\b(?:null|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun)\b/giu,
    word=>String(words.indexOf(word.toLowerCase())));
  const parts = join(spoken).split("Dein Code ist ");
  if (parts.length !== 2 || normalize(parts[0] + "Dein Code ist " + digits(parts[1])) !== normalize(c.review)) return false;
  const match = /^(?:freigabe|approve)\s+([0-9](?:\s*[0-9]){3})[.!]?$/iu.exec(digits(join(reply)));
  return !!match && match[1].replace(/\s/g,"") === c.code;
}
