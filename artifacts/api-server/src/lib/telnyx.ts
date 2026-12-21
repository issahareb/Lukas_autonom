// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libTelnyxMessages as localizedCopy } from "../locales/de";
import { createHmac, createPublicKey, randomUUID, timingSafeEqual, verify } from "node:crypto";

const API = "https://api.telnyx.com/v2";
const E164 = /^\+[1-9]\d{5,14}$/;
export const isTelnyx = () => (process.env.LUKAS_TELEFON_ANBIETER ?? "twilio") === "telnyx";
export const telnyxReady = () => Boolean(process.env.TELNYX_API_KEY && process.env.TELNYX_NUMMER &&
  process.env.TELNYX_APP_ID && process.env.TELNYX_PUBLIC_KEY && process.env.OPENAI_PROJECT_ID &&
  process.env.OPENAI_WEBHOOK_SECRET);

function telnyxOperation(pathValue: string): string {
  if (/^\/phone_numbers(?:[/?]|$)/.test(pathValue)) return "Nummernstatus";
  if (/^\/texml\/calls\//.test(pathValue)) return "Anrufaufbau";
  if (/^\/texml_applications(?:[/?]|$)/.test(pathValue)) return "TeXML-Konfiguration";
  if (/^\/outbound_voice_profiles(?:[/?]|$)/.test(pathValue)) return "Sprachprofil";
  return "API-Anfrage";
}

export async function telnyxEnquiry<T>(pathValue: string, body?: unknown, method?: "PATCH"): Promise<T> {
  const key = process.env.TELNYX_API_KEY?.trim();
  if (!key) throw new Error(localizedCopy.telnyxEnquiryTelnyxApiKeyMissing);
  const res = await fetch(`${API}${pathValue}`, {
    redirect: "error",
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const rawCode = (data as { errors?: Array<{ code?: unknown }> } | null)?.errors?.[0]?.code;
    // Never reflect raw provider descriptions, request paths, credentials or URLs.
    const code = typeof rawCode === "string" && /^\d{5}$/.test(rawCode) ? rawCode :
      typeof rawCode === "number" && Number.isInteger(rawCode) && rawCode >= 10000 && rawCode <= 99999
        ? String(rawCode) : "unbekannt";
    const hint = code === "10010"
      ? localizedCopy.hintTelnyxEnquiryTelnyxRefusesPermissionActionCheck
      : "";
    const error=new Error(localizedCopy.telnyxEnquiryTelnyxCode(`${res.status}`, `${telnyxOperation(pathValue)}`, `${code}`, `${hint}`));
    if(pathValue.startsWith("/texml/calls/") && (res.status===408 || res.status>=500)) error.name="UnconfirmedDial";
    throw error;
  }
  return data as T;
}

/** Ed25519 over timestamp|exact request bytes, including form-encoded TeXML. */
export function telnyxSignature(body: Buffer | undefined, timestamp: string, signature: string): boolean {
  const publicKey = process.env.TELNYX_PUBLIC_KEY?.trim();
  if (!body || !publicKey || !/^\d+$/.test(timestamp) || !signature) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  try {
    const raw = Buffer.from(publicKey, "base64");
    const sig = Buffer.from(signature, "base64");
    if (raw.length !== 32 || sig.length !== 64) return false;
    const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]), format: "der", type: "spki" });
    return verify(null, Buffer.concat([Buffer.from(`${timestamp}|`), body]), key, sig);
  } catch { return false; }
}

export type PhoneContext = { nummer: string; richtung: "eingehend" | "ausgehend"; anlass: string; exp: number; id: string; aufnahme?: boolean; mithoeren?: boolean };

/** Signed call context survives a restart and does not trust a SIP caller ID. */
export function phoneContext(number: string, direction: PhoneContext["richtung"], trigger = "", id: string = randomUUID(), recordingValue = false, monitor = false): string {
  const key = process.env.TELNYX_API_KEY;
  if (!key) throw new Error(localizedCopy.telnyxEnquiryTelnyxApiKeyMissing);
  if (number && !E164.test(number)) throw new Error(localizedCopy.phoneContextInvalidTelephoneNumber);
  const data = Buffer.from(JSON.stringify({ nummer: number, richtung: direction, anlass: trigger.slice(0, 1000), exp: Date.now() + 180000, id, aufnahme: recordingValue, mithoeren: monitor })).toString("base64url");
  return `${data}.${createHmac("sha256", key).update(data).digest("base64url")}`;
}

export function checkPhoneContext(token: string): PhoneContext | null {
  const key = process.env.TELNYX_API_KEY;
  if (!key || token.length > 8000) return null;
  try {
    const [data, signature, extra] = token.split(".");
    if (!data || !signature || extra) return null;
    const expected = createHmac("sha256", key).update(data).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const value = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!Number.isFinite(value.exp) || value.exp < Date.now() || value.exp > Date.now() + 180000 ||
      !["eingehend", "ausgehend"].includes(value.richtung) || typeof value.nummer !== "string" ||
      (value.nummer !== "" && !E164.test(value.nummer)) || typeof value.anlass !== "string" ||
      typeof value.id !== "string" || (value.aufnahme !== undefined && typeof value.aufnahme !== "boolean") ||
      (value.mithoeren !== undefined && typeof value.mithoeren !== "boolean")) return null;
    return value;
  } catch { return null; }
}

const xml = (text: string) => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]!));

export function telnyxStatusUrl(): string {
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  const base = process.env.LUKAS_PUBLIC_URL?.trim() || (domain ? `https://${domain}` : "");
  const url = new URL(base);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error(localizedCopy.telnyxStatusUrlPublicHttpsAddressCallStatus);
  return new URL("/api/telefon/telnyx/status", url).href;
}

export function telnyxSipRegion(): string {
  const region = process.env.TELNYX_SIP_REGION?.trim() || "Europe";
  if (!["US", "Europe", "Canada", "Australia", "Middle East"].includes(region)) {
    throw new Error(localizedCopy.telnyxSipRegionInvalidTelnyxSipRegion);
  }
  return region;
}

export function telnyxXml(number: string, direction: PhoneContext["richtung"], trigger = "", id?: string, recordingValue = false, monitor = false): string {
  const project = process.env.OPENAI_PROJECT_ID?.trim();
  if (!project || !/^proj_[A-Za-z0-9_-]+$/.test(project)) throw new Error(localizedCopy.telnyxXmlOpenaiProjectIdMissingInvalid);
  const host = process.env.OPENAI_SIP_HOST ?? "sip.api.openai.com";
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) throw new Error(localizedCopy.telnyxXmlInvalidSipHost);
  const token = phoneContext(number, direction, trigger, id, recordingValue, monitor);
  const callback = id ? ` statusCallback="${xml(telnyxStatusUrl() + "?anruf=" + encodeURIComponent(id))}" statusCallbackMethod="POST" statusCallbackEvent="initiated ringing answered completed"` : "";
  if (recordingValue && (!id || direction !== "ausgehend")) throw new Error(localizedCopy.telnyxXmlRecordingRequiresAssociatedOutgoingCall);
  const recording = recordingValue ? ` record="record-from-answer-dual" recordingChannels="dual" recordingStatusCallback="${xml(new URL("/api/telefon/telnyx/aufnahme", telnyxStatusUrl()).href + "?anruf=" + encodeURIComponent(id!))}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="in-progress completed absent" sendRecordingUrl="false"` : ' record="do-not-record"';
  if (monitor && (!id || direction !== "ausgehend")) throw new Error(localizedCopy.telnyxXmlListeningRequiresAssignedOutgoingCall);
  let stream = "";
  if (monitor) {
    const streamUrl = new URL("/api/telefon/telnyx/live", telnyxStatusUrl());
    streamUrl.protocol = "wss:";
    streamUrl.searchParams.set("ticket", monitorTicket(id!));
    stream = `<Start><Stream url="${xml(streamUrl.href)}" track="both_tracks" codec="PCMU" enableReconnect="true" /></Start>`;
  }
  // TLS protects SIP signaling; GPT Live requires additional SRTP for audio.
  const target = `sip:${project}@${host};transport=tls;secure=srtp?X-Lukas-Context=${encodeURIComponent(token)}`;
  // Outbound TeXML runs after the person answers. Silence replaces Telnyx's
  // default ringback while the SIP leg connects; answerOnBridge cannot do that
  // for an already answered call. Inbound callers keep their normal ringback.
  const ringback = direction === "ausgehend"
    ? ` audioUrl="${xml(new URL("/audio/telnyx-ringback-silence.wav", telnyxStatusUrl()).href)}"`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${stream}<Dial answerOnBridge="true" timeout="30"${ringback}${recording}><Sip sipRegion="${xml(telnyxSipRegion())}"${callback}>${xml(target)}</Sip></Dial></Response>`;
}

export type TelnyxStatus = {
  anbieter: "telnyx"; nummer: string; status: string; verbunden: boolean;
  konfiguriert: boolean; freigeschaltet: boolean; bereit: boolean; hinweis: string;
};

export async function telnyxStatus(): Promise<TelnyxStatus> {
  const number = process.env.TELNYX_NUMMER?.trim() ?? "";
  if (!E164.test(number)) throw new Error(localizedCopy.telnyxStandTelnyxNummerMissingInvalid);
  const result = await telnyxEnquiry<{ data: Array<{ phone_number: string; status: string; connection_id: string }> }>(
    `/phone_numbers?filter[phone_number]=${encodeURIComponent(number)}`,
  );
  const n = result.data.find(n => n.phone_number === number);
  if (!n) throw new Error(localizedCopy.telnyxStandConfiguredPhoneNumberDoesNot);
  const connected = Boolean(process.env.TELNYX_APP_ID && n.connection_id === process.env.TELNYX_APP_ID);
  const configured = telnyxReady() && connected;
  const unlocked = n.status === "active";
  return { anbieter: "telnyx", nummer: number, status: n.status, verbunden: connected, konfiguriert: configured, freigeschaltet: unlocked,
    bereit: configured && unlocked,
    hinweis: !unlocked ? localizedCopy.hinweisTelnyxStandTelnyxHasNotYetUnlocked(`${n.status}`) :
      !configured ? localizedCopy.hinweisTelnyxStandTechnicalEquipmentStillIncomplete : localizedCopy.hinweisTelnyxStandCallAuthorizationSipConnectionAudio,
  };
}

export async function dialTelnyx(number: string, trigger: string, id?: string, recordingValue = false, monitor = false): Promise<string | null> {
  if (!E164.test(number)) throw new Error(localizedCopy.telnyxChooseInvalidDestinationNumber);
  const status = await telnyxStatus();
  if (!status.bereit) throw new Error(status.hinweis);
  if (id) {
    // The connection-scoped dial endpoint inherits the application's callback.
    // Do not rely on unsupported StatusCallback fields in its request body.
    const path = `/texml_applications/${encodeURIComponent(process.env.TELNYX_APP_ID!)}`;
    const app = await telnyxEnquiry<{ data: { status_callback?: string; status_callback_method?: string } }>(path);
    const callback = telnyxStatusUrl();
    if (app.data.status_callback !== callback || app.data.status_callback_method !== "post") {
      await telnyxEnquiry(path, { status_callback: callback, status_callback_method: "post" }, "PATCH");
    }
  }
  const result = await telnyxEnquiry<{ call_sid?: string; sid?: string; to?: string; To?: string }>(`/texml/calls/${encodeURIComponent(process.env.TELNYX_APP_ID!)}`, {
    From: status.nummer, To: number, Texml: telnyxXml(number, "ausgehend", trigger, id, recordingValue, monitor),
  });
  const reference=result?.call_sid ?? result?.sid;
  if(typeof reference!=="string" || !/^[\w:.-]{1,160}$/.test(reference) ||
      [result?.to,result?.To].some(to=>to!==undefined && to!==number)) return null;
  return reference;
}

/** Provider-only ingestion capability, independent of SIP context and dashboard credentials. */
export function monitorTicket(id: string): string {
  const key = process.env.TELNYX_API_KEY;
  if (!key) throw new Error(localizedCopy.telnyxEnquiryTelnyxApiKeyMissing);
  const data = Buffer.from(JSON.stringify({ id, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString("base64url");
  return `${data}.${createHmac("sha256", key).update("telefon-live:" + data).digest("base64url")}`;
}
export function checkMonitorTicket(ticket: string): string | null {
  try {
    if (!process.env.TELNYX_API_KEY || ticket.length > 1024) return null;
    const [data, mac, extra] = ticket.split(".");
    if (!data || !mac || extra) return null;
    const expected = createHmac("sha256", process.env.TELNYX_API_KEY).update("telefon-live:" + data).digest();
    const actual = Buffer.from(mac, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const value = JSON.parse(Buffer.from(data, "base64url").toString());
    if (!/^[a-f0-9-]{36}$/i.test(value.id) || !Number.isFinite(value.exp) || value.exp < Date.now() || value.exp > Date.now() + 12 * 60 * 60 * 1000) return null;
    return value.id;
  } catch { return null; }
}

// Preserve the existing module API for consumers.
export { isTelnyx as istTelnyx };
export { telnyxReady as telnyxBereit };
export { telnyxEnquiry as telnyxAnfrage };
export { telnyxSignature as telnyxSignatur };
export type { PhoneContext as TelefonKontext };
export { phoneContext as telefonKontext };
export { checkPhoneContext as pruefeTelefonKontext };
export { dialTelnyx as telnyxWaehle };
export { monitorTicket as mithoerTicket };
export { checkMonitorTicket as pruefeMithoerTicket };

export { telnyxStatus as telnyxStand };
export type { TelnyxStatus as TelnyxStand };
