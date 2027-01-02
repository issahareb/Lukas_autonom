// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { attest, executions } from "./execution";
import { moduleEnabled } from "./modules";
import { libPhoneMessages as localizedCopy } from "../locales/de";
/*
 * Lukas on the phone. Two directions, but only ONE way through the code: Incoming caller ->
 * Telnyx/TeXML or Twilio/SIP -> OpenAI -> Webhook here Starting Lukas -> selected provider chooses
 * -> connects to OpenAI - > OpenAI - >> same webhook here The phone provider chooses the number and
 * connects the conversation via SIP. We accept it through GPT Live; the provider allocation is
 * preserved; the caller's number decides WHAT Lukas someone gets; a phone line is open; without this
 * check, every caller operator would get private merit in the ear.
 */
import { db } from "@workspace/db";
import { phoneNumbers, phoneCalls } from "@workspace/db";
import { and, desc, eq, gte } from "drizzle-orm";
import { buildSystemPrompt } from "./system-prompt";
import { buildPublicSystemPrompt } from "./public-prompt";
import { phoneBusinessPrompt, phoneCallbackContext } from "./business-phone";
import { withOperator } from "./operator";
import { VOICE_RULE } from "./ai/voice-session";
import { acceptLiveSipSession, rejectLiveSipSession } from "./ai/live-session";
import { logger } from "./logger";
import type { OwnerCallGrant } from "./owner-call-grant";
import { isTelnyx, dialTelnyx, type PhoneContext } from "./telnyx";
import { newTrackedCall, updateCall } from "./phone-status";
import { findPhoneContacts, phoneContacts } from "./phone-contacts";
import { phoneNumber } from "./phone-number";
import { phoneOwnerContactId } from "./phone-owner";
import { currentCall } from "./current-call";

export type Tier = "privat" | "oeffentlich" | "gesperrt";

/**
 * The same number comes in as "+4915112345678", "004915113345678" or "sip:4915114345678@something"
 * depending on the provider.
 */
export function normalize(rawValue: string): string {
  return phoneNumber(rawValue);
}

/** Draw the number from a SIP-From header (“Name” <sip:49151...@host>). */
export function numberFromSip(header: string): string {
  const hits = header.match(/sip:([^@;>]+)/i);
  return normalize(hits ? hits[1] : header);
}

/*
 * Calls that Lukas just started himself. When Twilio connects our own number to the SIP trunk, the
 * call arrives at the webhook like everyone else — except we know the occasion. It's parked here for
 * a short time and picked up when we connect. Consciously in memory, there are seconds between
 * dialing and losing weight. If a restart does not survive, the call is gone anyway.
 */
const pendingOutgoing = new Map<string, { anlass: string; seit: number }>();
const OUTGOING_VALID_MS = 120_000;

function parkTrigger(number: string, trigger: string): void {
  pendingOutgoing.set(normalize(number), { anlass: trigger, seit: Date.now() });
}

function getTrigger(number: string): string | null {
  const key = normalize(number);
  const entry = pendingOutgoing.get(key);
  if (!entry) return null;
  if (Date.now() - entry.seit > OUTGOING_VALID_MS) {
    pendingOutgoing.delete(key);
    return null;
  }
  // Provider repeats must retain the same cause until acceptance is successful, and a network error
  // must not consume it.
  return entry.anlass;
}

/** Choose the L.U.K.A.S. access level for this number. Unknown callers get public access. */
export async function tierFor(number: string): Promise<{ stufe: Tier; name: string; id?: number; createdAt?: Date }> {
  const key = normalize(number);
  if (!key) return { stufe: "oeffentlich", name: "" };

  const [hits] = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.nummer, key))
    .limit(1);

  if (!hits) return { stufe: "oeffentlich", name: "" };

  // Last-seen bookkeeping must never keep an accepted caller waiting.
  void db
    .update(phoneNumbers)
    .set({ zuletztGesehen: new Date() })
    .where(eq(phoneNumbers.id, hits.id))
    .catch(() => {});

  const tier = (["privat", "oeffentlich", "gesperrt"] as const).includes(hits.stufe as Tier)
    ? (hits.stufe as Tier)
    : "oeffentlich";
  return { stufe: tier, name: hits.name, id: hits.id, createdAt: hits.createdAt };
}

type InboundContactContext = { anlass: string; detail: string; richtung: string; ergebnis: string; createdAt: Date };

/**
 * Small, contact-scoped recall for inbound calls. Caller ID selects the contact,
 * but is not treated as proof of identity: history is context for Lukas, never
 * permission to disclose private instructions or execute tools.
 */
async function inboundContactContext(number: string, tier: Tier, createdAt?: Date): Promise<string> {
  const key = normalize(number);
  if (!key || !createdAt || tier === "gesperrt") return "";
  const rows = await db.select({
    anlass: phoneCalls.anlass, detail: phoneCalls.detail, richtung: phoneCalls.richtung,
    ergebnis: phoneCalls.ergebnis, createdAt: phoneCalls.createdAt,
  }).from(phoneCalls).where(and(eq(phoneCalls.nummer, key), eq(phoneCalls.stufe, tier), gte(phoneCalls.createdAt, createdAt))).orderBy(desc(phoneCalls.createdAt)).limit(6) as InboundContactContext[];
  const relevant = rows.filter(row => row.anlass.trim() || row.detail.trim()).slice(0, 4);
  if (!relevant.length) return "";
  const lines = relevant.map(row => {
    const when = row.createdAt instanceof Date ? row.createdAt.toISOString().slice(0, 10) : "";
    const reason = row.anlass.trim().slice(0, 600);
    const detail = row.detail.trim().slice(0, 300);
    return [when, row.richtung, row.ergebnis, reason && `Anlass: ${reason}`, detail && `Stand: ${detail}`].filter(Boolean).join(" · ");
  });
  return localizedCopy.inboundContactContextPreviousTelephoneHistoryNumberContext(`${lines.join("\n")}`);
}

export async function log(entry: {
  richtung: "eingehend" | "ausgehend";
  nummer: string;
  ergebnis: string;
  stufe?: string;
  anlass?: string;
  detail?: string;
  kontextId?: string;
}): Promise<void> {
  await db
    .insert(phoneCalls)
    .values({
      richtung: entry.richtung,
      nummer: normalize(entry.nummer),
      ergebnis: entry.ergebnis,
      stufe: entry.stufe ?? "oeffentlich",
      anlass: entry.anlass ?? "",
      detail: (entry.detail ?? "").slice(0, 500),
      ...(entry.kontextId ? { kontextId: entry.kontextId, zielStatus: "in-progress", sipStatus: "in-progress", liveBereit: true } : {}),
    })
    .catch((err) => logger.warn({ err }, "Call could not be logged"));
}

/** The instructions for that exact caller. */
async function instructionsForAgent(tier: Tier, name: string, trigger: string | null, recording = false, monitor = false, owner = false): Promise<string> {
  const basis =
    tier === "privat" ? await buildSystemPrompt() : await buildPublicSystemPrompt("telefon");

  const who = name ? localizedCopy.whoInstructionsForAreTalking(`${name}`) : "";

  /*
   * A phone call is not a chat: there is no screen, no one can scroll back, and getting a record
   * read out is an imperative.
   */
  const amPhone = localizedCopy.amPhoneInstructionsAreTelefonierstGreenSpeakShort(`${who}`);

  const reasonValue = trigger
    ? localizedCopy.reasonValueInstructionsVeBeenCallingOccasionCome(`${trigger}`)
    : "";

  const recordingHint = recording
    ? localizedCopy.recordingHintInstructionsConsentRecordingConversationAlreadyGiven
    : "";
  const ownerJob = owner
    ? localizedCopy.ownerJobInstructionsPrivatePhoneCallBetreiberThat
    : "";
  return `${VOICE_RULE}\n\n${amPhone}${reasonValue}${recordingHint}${monitor ? localizedCopy.instructionsForAgentPriorWrittenConsentLiveListening : ""}\n\n${basis}${ownerJob}`;
}

/*
 * The number display is not identifiable. This is the most unpleasant place in the whole system, and
 * it is written out here instead of disappearing into a documentary. the access check decides on the
 * number in the SIP-From header whether the caller operator gets FULL private prompts — memories,
 * goals, diary. This number claims the calling network, not the caller and not us, and it can be
 * unlocked on the telephone network with a VoIP connection; that is exactly what every second
 * telephone fraud is based on. If you know Operator's number — it was in this public repository —
 * and Lukas' number, you can announce what Lukas knows about Operator. Private contacts alone do not
 * receive tools. A separate, express configuration LUKAS_TELEFON_OWNER_CONTACT_ID allows tools for
 * this private database contact and only for incoming calls with verified provider context.
 * LUKAS_TELEFON_STRENG also blocks this tool release. This owner approval is a deliberate extension
 * of the caller ID balance: provider signatures prevent fake webhooks, not number spoofing.
 * Comfortable, and the risk is giving away to someone who already knows both numbers and can fiddle
 * numbers, which is the state without LUKAS_TELEFON_STRENG. Incoming calls NEVER get the private
 * prompt — only calls that Lukas himself has chosen. Calls operator, he talks to the public Lukas
 * who knows him by name; if he wants the private one, he has himself called back. Technically the
 * same as 2, just as a habit. default is 1 because 2 operator narrows the access to its own Lukas and
 * this decision is not made incidentally. As long as 1 is valid, every such call is accompanied by a
 * warning in the protocol – a residual risk that no one sees is not one that someone weighs.
 */
export function actualTier(
  registered: Tier,
  fromLukasSelected: boolean,
  number: string,
): Tier {
  if (registered !== "privat" || fromLukasSelected) return registered;

  /*
   * Not strictly as a standard — this remains Operator’s decision. Unlike the droplet, it is NOT
   * about jacking Lukas in, but about giving it away to third parties: a failable phone number opens
   * the full private prompt. The switch exists, the risk is advertised in docs/SAFERITYMODELL.md —
   * but the default constricts Operator’s own access to his Lukas, and this balance he makes, not an
   * audit and not me. LUKAS_TELEFON_STRENG=true turns it sharp.
   */
  const strict = (process.env.LUKAS_TELEFON_STRENG ?? "false").trim().toLowerCase() === "true";
  if (strict) {
    logger.info(
      { nummer: number },
      "L.U.K.A.S. is using public access for this private number. Caller ID alone cannot authenticate a caller.",
    );
    return "oeffentlich";
  }

  logger.warn(
    { nummer: number },
    localizedCopy.actualTierIncomingCallsGetPrivatePrompt +
      localizedCopy.actualTierLukasTelefonStrengTrueOnly,
  );
  return registered;
}

/**
 * The caller, meanwhile, is on the line and he stops quiet — so nothing happens here that can wait.
 */
export async function acceptCall(callId: string, fromNumber: string, context?: PhoneContext): Promise<Tier> {
  fromNumber = context?.nummer ?? fromNumber;
  const { stufe: registered, name, id, createdAt } = await tierFor(fromNumber);
  const openTrigger = !context ? pendingOutgoing.get(normalize(fromNumber)) : undefined;
  const trigger = context ? (context.richtung === "ausgehend" ? context.anlass : null) : getTrigger(fromNumber);
  const outgoing = context ? context.richtung === "ausgehend" : trigger !== null;
  const tier = actualTier(registered, outgoing, fromNumber);
  const inboundHistory = !outgoing && name ? inboundContactContext(fromNumber, tier, createdAt).catch(err => {
    logger.warn({ err }, "Inbound contact history could not be loaded"); return "";
  }) : Promise.resolve("");

  if (tier === "gesperrt") {
    await rejectCall(callId, localizedCopy.takeAnBlockedNumber);
    await log({ richtung: "eingehend", nummer: fromNumber, ergebnis: "abgewiesen", stufe: tier });
    return tier;
  }

  const ownerContactId = phoneOwnerContactId({ id, stufe: tier, nummer: fromNumber, kontext: context });
  const statusId = context?.id ?? callId;
  let logReady = context?.richtung === "ausgehend";
  let endReason: string | undefined;
  const saveEnd = async (reason: string) => {
    endReason = reason;
    if (!logReady) return;
    await updateCall(statusId, { detail: reason === "mailbox" ? localizedCopy.detailSaveEndMailboxDetectedCallTerminated
      : reason === "verabschiedet" ? localizedCopy.detailSaveEndEndedAfterAdoptionWithoutFurther : "Sprachsitzung beendet.", sipStatus: "completed" });
  };
  await acceptLiveSipSession({
    sessionId: callId,
    telefonKontextId: context?.id,
    telefonPeer: { nummer: normalize(fromNumber), richtung: outgoing ? "ausgehend" : "eingehend" },
    onTelefonEnd: saveEnd,
    telefonBusiness: !outgoing && ownerContactId === undefined,
    // Build the private backend prompt only when the first task needs it.
    instructions: async () => (await instructionsForAgent(tier, name, trigger, context?.aufnahme === true, context?.mithoeren === true, ownerContactId !== undefined)) + "\n\n" + await inboundHistory + (!outgoing && ownerContactId === undefined ? "\n\n" + await phoneBusinessPrompt() + "\n" + phoneCallbackContext(normalize(fromNumber)) : ""),
    visibility: tier === "privat" ? "private" : "public",
    initialCommentary: withOperator((outgoing
      ? localizedCopy.initialCommentaryTakeCalledYourselfGreetingsBriefly(`${name || localizedCopy.otherParty}`, `${(trigger || localizedCopy.scheduledCallback).slice(0, 1000)}`)
      : localizedCopy.initialCommentaryTakeCallerHasReachedGreetingsBriefly(`${name ? localizedCopy.assignedContact(`${name}`) : ""}`, `${name ? localizedCopy.checkHistory : ""}`)) +
      (ownerContactId !== undefined
        ? localizedCopy.initialCommentaryTakeServerSideSharedPrivateOwner
        : "")),
    allowTools: ownerContactId !== undefined,
    ...(ownerContactId !== undefined ? { telefonOwnerContactId: ownerContactId } : {}),
  });
  if (openTrigger && pendingOutgoing.get(normalize(fromNumber)) === openTrigger) {
    pendingOutgoing.delete(normalize(fromNumber));
  }

  if (context?.richtung === "ausgehend") {
    // Outbound TeXML is executed only after the destination answers. The
    // successful Live SIP accept and attached sideband confirm the LUKAS leg.
    await updateCall(context.id, { liveBereit: true, zielStatus: "in-progress", sipStatus: "in-progress", stufe: tier })
      .catch(err => logger.warn({ err }, "Live call status could not be saved"));
    return tier;
  }

  await log({
    richtung: outgoing ? "ausgehend" : "eingehend",
    nummer: fromNumber,
    ergebnis: "angenommen",
    stufe: tier,
    anlass: trigger ?? "",
    kontextId: statusId,
  });
  logReady = true;
  if (endReason) await saveEnd(endReason);
  return tier;
}

export async function rejectCall(sessionId: string, reasonValue: string): Promise<void> {
  try {
    await rejectLiveSipSession(sessionId);
  } catch (err) {
    logger.warn({ err, grund: reasonValue }, "Live call could not be rejected");
    throw err;
  }
}

/**
 * Lukas calls. Twilio chooses and connects the conversation taken by TwiML to the SIP trunk — from
 * there it runs through the same webhook as an incoming call. So the occasion is parked beforehand.
 */
/*
 * There are two ways, and in the console they are located in different places: Account SID + Auth
 * Token on the homepage under "Account Info" API Key (SK...) + Secret under "API keys & tokens" Both
 * work as basic authentic. API Key is the better way — it can be pulled back one at a time without
 * everything else stopping. Account SID is ALWAYS needed, even with API Key: it is in the path of
 * the URL, not in the login.
 */
export function twilioAccess(): { sid: string; nutzer: string; geheim: string } | null {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  if (!sid) return null;

  const key = process.env.TWILIO_API_KEY?.trim();
  const secret = process.env.TWILIO_API_SECRET?.trim();
  if (key && secret) return { sid, nutzer: key, geheim: secret };

  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (token) return { sid, nutzer: sid, geheim: token };

  return null;
}

export type CallStartResult = { status: "started" | "blocked" | "uncertain"; message: string; callId?: string; providerReference?:string; destination?:string };
export async function startCall(number: string, trigger: string, ownerCallGrant?: OwnerCallGrant, conversationId?: number, structured = false,
  record?:import("@workspace/lukas-core/agent/effect-receipt").RecordEvidence): Promise<string> {
  const result = await startCallWithStatus(number, trigger, ownerCallGrant, conversationId);
  const {providerReference,destination,...visible}=result;
  if(result.status==="started" && providerReference && destination)
    record?.({kind:"call",status:"started",destination,reference:providerReference});
  return structured ? JSON.stringify(visible) : result.message;
}

export async function startCallWithStatus(number: string, trigger: string, ownerCallGrant?: OwnerCallGrant, conversationId?: number): Promise<CallStartResult> {
  if (!moduleEnabled("phone")) return { status:"blocked", message:"Telephone module disabled" };
  if (!number.trim()) return { status: "blocked", message: localizedCopy.startCallWithContactNamePhoneNumberMissing };
  // A name must resolve uniquely before any dialing or one-use grant is consumed.
  if (!/^[+\d\s()./-]+$/.test(number.trim())) {
    const contacts = await findPhoneContacts(number);
    if (contacts.length !== 1) return { status: "blocked", message: contacts.length
      ? localizedCopy.startCallWithSeveralContactsFitBetreiberAsk(`${await phoneContacts(number)}`)
      : localizedCopy.startCallWithNoContactFoundAskName };
    number = "+" + contacts[0].nummer;
  }
  const access = twilioAccess();
  const sourceValue = process.env.TWILIO_NUMMER?.trim();
  const project = process.env.OPENAI_PROJECT_ID?.trim();

  if (!isTelnyx() && (!access || !sourceValue || !project)) {
    return { status: "blocked", message: (
      localizedCopy.startCallWithThereStillNoAccessData +
      localizedCopy.startCallWithTwilioNummerOpenaiProjectId +
      localizedCopy.startCallWithPlusTwilioApiSecretTwilio
    ) };
  }

  const goal = normalize(number);
  if (!/^[1-9]\d{5,14}$/.test(goal)) return { status: "blocked", message: localizedCopy.startCallWithValidTelephoneNumberCountryCode };
  const [entry] = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.nummer, goal))
    .limit(1);

  // Only an authenticated Dashboard request may authorize an unknown target.
  // Consume its exact-target capability before any provider side effect.
  // Existing contact restrictions always win; no contact permissions are saved.
  const once = !entry && ownerCallGrant?.(goal) === true;
  if (!once && (!entry?.darfAngerufenWerden || entry.stufe === "gesperrt")) {
    await log({ richtung: "ausgehend", nummer: goal, ergebnis: "abgewiesen", anlass: trigger });
    return { status: "blocked", message: entry
      ? localizedCopy.startCallWithNumberNotSharedCallBetreiber
      : localizedCopy.startCallWithNewNumberNeedExplicitCall };
  }

  if (isTelnyx()) {
    const recording = entry?.aufnahmeZustimmung === true;
    const monitor = entry?.mithoerenZustimmung === true;
    const id = await newTrackedCall(goal, trigger, conversationId, recording ? {
      aufnahmeZustimmung: true, aufnahmeQuelle: entry.aufnahmeQuelle, aufnahmeBestaetigtAm: entry.aufnahmeBestaetigtAm,
    } : undefined, monitor ? {
      mithoerenZustimmung: true, mithoerenQuelle: entry.mithoerenQuelle, mithoerenBestaetigtAm: entry.mithoerenBestaetigtAm,
    } : undefined);
    try {
      const sid = await dialTelnyx(`+${goal}`, trigger, id, recording, monitor);
      if(!sid) throw Object.assign(new Error("Missing dial reference"),{name:"UnconfirmedDial"});
      await updateCall(id, { providerSid: sid }).catch(()=>{throw Object.assign(Error("Dial receipt storage unavailable"),{name:"UnconfirmedDial"});});
      attest("dial_accepted",sid,["+"+goal,id]);
      return { status: "started", message: localizedCopy.startCallWithMCallingRightNowCall(`${entry?.name || "+" + goal}`, `${id}`, ""), callId: id,providerReference:sid,destination:"+"+goal };
    } catch (err) {
      const detail = err instanceof Error ? err.message : localizedCopy.detailStartCallTelnyxCallFailed;
      const uncertain = err instanceof Error && ["TimeoutError", "AbortError", "TypeError","UnconfirmedDial"].includes(err.name);
      await updateCall(id, { ...(uncertain ? {} : { zielStatus: "failed" }),
        detail: uncertain ? localizedCopy.detailCatchProviderResponseMissingWhetherCall : detail }).catch(() => {});
      if (uncertain) return { status: "uncertain", callId: id, message: localizedCopy.startCallWithProviderResponseMissingWhetherCall(`${goal}`, `${id}`) };
      throw new Error(detail);
    }
  }
  if (!access || !sourceValue || !project) throw new Error("Twilio-Zugangsdaten fehlen.");
  const { sid } = access;
  const sipGoal = `sip:${project}@${process.env.OPENAI_SIP_HOST ?? "sip.api.openai.com"};transport=tls`;
  const twiml = `<Response><Dial answerOnBridge="true"><Sip>${sipGoal}</Sip></Dial></Response>`;

  const callId=executions.getStore() ? await newTrackedCall(goal,trigger,conversationId) : undefined;
  parkTrigger(goal, trigger);

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `Basic ${Buffer.from(`${access.nutzer}:${access.geheim}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: `+${goal}`, From: sourceValue, Twiml: twiml }),
    signal: AbortSignal.timeout(15000),
  });

  const ambiguous:CallStartResult={status:"uncertain",message:"Anruf nicht bestätigt. Bitte vor einem neuen Versuch den Anbieterstatus prüfen."};
  if (res.status===408 || res.status>=500) return ambiguous;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    await log({
      richtung: "ausgehend",
      nummer: goal,
      ergebnis: "fehlgeschlagen",
      anlass: trigger,
      detail: text,
    });
    return { status: "blocked", message: localizedCopy.startCallWithCallDidNotGoOut(`${res.status}`, `${text.slice(0, 200)}`) };
  }

  const reply=await res.json().catch(()=>null) as {sid?:unknown;to?:unknown;error_code?:unknown;status?:unknown}|null;
  if(typeof reply?.sid!=="string" || !/^[\w-]{1,160}$/.test(reply.sid) ||
    (reply.to!==undefined && reply.to!=="+"+goal) || reply.error_code || ["failed","canceled"].includes(String(reply.status)))
    return ambiguous;
  if(callId) {
    try { await updateCall(callId,{providerSid:reply.sid}); }
    catch {return {...ambiguous,callId};}
  } else await log({ richtung: "ausgehend", nummer: goal, ergebnis: "gewaehlt", anlass: trigger });
  attest("dial_accepted",reply.sid,["+"+goal,callId]);
  return { status: "started", callId,message: `Ich rufe ${entry?.name || "+" + goal} gerade an.`,providerReference:reply.sid,destination:"+"+goal };
}

/** The last calls for the dashboard. */
export async function lastCalls(limitValue = 30) {
  const rows = await db.select().from(phoneCalls).orderBy(desc(phoneCalls.createdAt)).limit(limitValue);
  return rows.map(call => currentCall(call));
}

/*
 * Set up Twilio without a terminal • The facility consists of three calls to Twilio: create trunk,
 * have origination URI point on OpenAI, number. The server can do the same thing. It has the access
 * data as an environment variable anyway, and so they don't have to appear anywhere else: not in the
 * chat, not in the memory, not on a foreign computer.
 */

const TRUNK_NAME = "Lukas";

async function twilioEnquiry(
  url: string,
  form?: Record<string, string>,
): Promise<Record<string, unknown>> {
  const access = twilioAccess();
  if (!access) throw new Error("Twilio-Zugangsdaten fehlen.");

  const res = await fetch(url, {
    method: form ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${access.nutzer}:${access.geheim}`).toString("base64")}`,
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form ? new URLSearchParams(form) : undefined,
    signal: AbortSignal.timeout(20000),
  });

  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    // Twilio's error texts are usable - pass through instead of swallowing.
    throw new Error(`Twilio ${res.status}: ${data.message ?? text.slice(0, 200)}`);
  }
  return data;
}

function sipGoal(): string {
  const project = process.env.OPENAI_PROJECT_ID?.trim();
  if (!project) throw new Error(localizedCopy.sipGoalOpenaiProjectIdMissing);
  return `sip:${project}@${process.env.OPENAI_SIP_HOST ?? "sip.api.openai.com"};transport=tls`;
}

export type TwilioStatus = {
  nummern: Array<{ nummer: string; name: string }>;
  trunk: string | null;
  origination: string[];
  amTrunk: string[];
  ziel: string | null;
};

/** What is set up at Twilio right now. */
export async function twilioStatus(): Promise<TwilioStatus> {
  const access = twilioAccess();
  if (!access) throw new Error("Twilio-Zugangsdaten fehlen.");

  const account = (await twilioEnquiry(
    `https://api.twilio.com/2010-04-01/Accounts/${access.sid}/IncomingPhoneNumbers.json?PageSize=50`,
  )) as { incoming_phone_numbers?: Array<{ phone_number: string; friendly_name: string }> };

  const { trunks = [] } = (await twilioEnquiry(
    "https://trunking.twilio.com/v1/Trunks?PageSize=50",
  )) as { trunks?: Array<{ sid: string; friendly_name: string }> };
  const trunk = trunks.find((t) => t.friendly_name === TRUNK_NAME) ?? null;

  let origination: string[] = [];
  let amTrunk: string[] = [];
  if (trunk) {
    const o = (await twilioEnquiry(
      `https://trunking.twilio.com/v1/Trunks/${trunk.sid}/OriginationUrls`,
    )) as { origination_urls?: Array<{ sip_url: string; enabled: boolean }> };
    origination = (o.origination_urls ?? []).filter((u) => u.enabled).map((u) => u.sip_url);

    const n = (await twilioEnquiry(
      `https://trunking.twilio.com/v1/Trunks/${trunk.sid}/PhoneNumbers`,
    )) as { phone_numbers?: Array<{ phone_number: string }> };
    amTrunk = (n.phone_numbers ?? []).map((p) => p.phone_number);
  }

  return {
    nummern: (account.incoming_phone_numbers ?? []).map((n) => ({
      nummer: n.phone_number,
      name: n.friendly_name,
    })),
    trunk: trunk?.sid ?? null,
    origination,
    amTrunk,
    ziel: process.env.OPENAI_PROJECT_ID ? sipGoal() : null,
  };
}

/**
 * Create a drink, point to OpenAI, hang the number. Consciously, repeatable: every step checks to
 * see if it has already been done. A second click must not break anything — otherwise no one dares
 * to press it if something went wrong the first time.
 */
export async function twilioConfigure(number: string): Promise<string[]> {
  const access = twilioAccess();
  if (!access) throw new Error("Twilio-Zugangsdaten fehlen.");
  const goal = sipGoal();
  const steps: string[] = [];

  const { trunks = [] } = (await twilioEnquiry(
    "https://trunking.twilio.com/v1/Trunks?PageSize=50",
  )) as { trunks?: Array<{ sid: string; friendly_name: string }> };

  let trunkSid = trunks.find((t) => t.friendly_name === TRUNK_NAME)?.sid;
  if (trunkSid) {
    steps.push(localizedCopy.twilioConfigureTrunkWasAlreadyThere(`${TRUNK_NAME}`));
  } else {
    const newValue = (await twilioEnquiry("https://trunking.twilio.com/v1/Trunks", {
      FriendlyName: TRUNK_NAME,
    })) as { sid: string };
    trunkSid = newValue.sid;
    steps.push(`Trunk „${TRUNK_NAME}" angelegt.`);
  }

  const o = (await twilioEnquiry(
    `https://trunking.twilio.com/v1/Trunks/${trunkSid}/OriginationUrls`,
  )) as { origination_urls?: Array<{ sip_url: string }> };
  if ((o.origination_urls ?? []).some((u) => u.sip_url === goal)) {
    steps.push(localizedCopy.twilioConfigureOriginationAlreadyPointedOpenAi);
  } else {
    await twilioEnquiry(`https://trunking.twilio.com/v1/Trunks/${trunkSid}/OriginationUrls`, {
      FriendlyName: "OpenAI Realtime",
      SipUrl: goal,
      Priority: "10",
      Weight: "10",
      Enabled: "true",
    });
    steps.push(localizedCopy.twilioConfigureOriginationSetOpenAi);
  }

  const account = (await twilioEnquiry(
    `https://api.twilio.com/2010-04-01/Accounts/${access.sid}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(number)}`,
  )) as { incoming_phone_numbers?: Array<{ sid: string }> };
  const entry = account.incoming_phone_numbers?.[0];
  if (!entry) throw new Error(localizedCopy.twilioConfigureDoesNotBelongTwilioAccount(`${number}`));

  const already = (await twilioEnquiry(
    `https://trunking.twilio.com/v1/Trunks/${trunkSid}/PhoneNumbers`,
  )) as { phone_numbers?: Array<{ phone_number: string }> };
  if ((already.phone_numbers ?? []).some((p) => p.phone_number === number)) {
    steps.push(localizedCopy.twilioConfigureWasAlreadyTrunk(`${number}`));
  } else {
    await twilioEnquiry(`https://trunking.twilio.com/v1/Trunks/${trunkSid}/PhoneNumbers`, {
      PhoneNumberSid: entry.sid,
    });
    steps.push(localizedCopy.twilioConfigureHangedTrunk(`${number}`));
  }

  return steps;
}

// Preserve the existing module API for consumers.
export type { Tier as Stufe };
export { normalize as normalisiere };
export { numberFromSip as nummerAusSip };
export { tierFor as stufeFuer };
export { log as protokolliere };
export { actualTier as tatsaechlicheStufe };
export { acceptCall as nimmAn };
export { rejectCall as weiseAb };
export { twilioAccess as twilioZugang };
export type { CallStartResult as AnrufStartErgebnis };
export { startCall as starteAnruf };
export { startCallWithStatus as starteAnrufMitStatus };
export { lastCalls as letzteAnrufe };
export { twilioConfigure as twilioEinrichten };

export { twilioStatus as twilioStand };
export type { TwilioStatus as TwilioStand };
