// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libCallbacksMessages as localizedCopy } from "../locales/de";
/** Durable user-requested calls. No model runs in the scheduler. */
import { withActionLedger } from "./action-ledger";
import { emergencyStopActive } from "./emergency-stop-state";
import { randomUUID } from "node:crypto";
import { calendarInstant } from "@workspace/lukas-core/agent/calendar-instant";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { findPhoneContacts } from "./phone-contacts";
import { normalize, startCallWithStatus } from "./phone";

type Job = { id: string; kontakt_id: number | null; nummer: string; anlass: string; faellig_am: Date; status: string; conversation_id: number | null };
export function callbackTime(input: { in_minuten?: unknown; zeitpunkt?: unknown; timeZone?: unknown }, now = Date.now()): Date {
  if ((input.in_minuten !== undefined) === (input.zeitpunkt !== undefined)) throw new Error(localizedCopy.callbackTimeSpecifyExactlyOneTimeMinuten);
  let at: number;
  if (input.in_minuten !== undefined) {
    if (typeof input.in_minuten !== "number" || !Number.isFinite(input.in_minuten) || input.in_minuten < 1) throw new Error(localizedCopy.callbackTimeLeastOneMinuteAdvanceRequired);
    at = now + input.in_minuten * 60_000;
  } else {
    if (typeof input.zeitpunkt !== "string" || !/(Z|[+-]\d{2}:\d{2})$/.test(input.zeitpunkt)) throw new Error(localizedCopy.callbackTimeTimeRequiredDateTimeTime);
    try { at = calendarInstant(input.zeitpunkt,input.timeZone); }
    catch { throw Error(localizedCopy.callbackTimeTimeRequiredDateTimeTime); }
  }
  if (!Number.isFinite(at) || at < now + 30_000 || at > now + 30 * 86400_000) throw new Error(localizedCopy.callbackTimeCallBackTimeMustFuture);
  return new Date(at);
}
export async function scheduleCallback(input: Record<string, unknown>, ctx: { telefonOwnerContactId?: number; conversationId?: number; signal?: AbortSignal },
  record?:import("@workspace/lukas-core/agent/effect-receipt").RecordEvidence) {
  const at = callbackTime(input);
  const target = typeof input.nummer === "string" ? input.nummer.trim() : "";
  let id: number;
  if (!target || /^(mich|mir|ich|(?:meine|deine|betreiber) nummer)$/i.test(target)) {
    if (!ctx.telefonOwnerContactId) throw new Error(localizedCopy.planeCallbackCallBackDestinationMissingCall);
    id = ctx.telefonOwnerContactId;
  } else {
    const contacts = /^[+\d\s()./-]+$/.test(target)
      ? (await pool.query("SELECT id FROM lukas_telefon_nummern WHERE nummer=$1", [normalize(target)])).rows
      : await findPhoneContacts(target);
    if (contacts.length !== 1) throw new Error(localizedCopy.planeCallbackCallbackDestinationNotUniquelyStored);
    id = contacts[0].id;
  }
  const reason = typeof input.anlass === "string" ? input.anlass.trim().slice(0, 2000) : localizedCopy.reasonPlaneCallbackAgreedRecall;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Lock the contact, serializing scheduling from concurrent delegates/replicas.
    const { rows: [contact] } = await client.query("SELECT id, nummer, stufe, darf_angerufen_werden FROM lukas_telefon_nummern WHERE id=$1 FOR UPDATE", [id]);
    if (!contact || contact.stufe === "gesperrt" || !contact.darf_angerufen_werden) throw new Error(localizedCopy.planeCallbackContactNotSharedOutgoingCalls);
    const existing = await client.query("SELECT id, faellig_am, status FROM lukas_rueckrufe WHERE kontakt_id=$1 AND status IN ('geplant','startet')", [id]);
    if (existing.rows.length) {
      await client.query("COMMIT");
      return JSON.stringify({ ...existing.rows[0], bereits_vorhanden: true, hinweis: localizedCopy.hinweisPlaneCallbackNoSecondOrderCreatedCancel });
    }
    ctx.signal?.throwIfAborted();
    const key = randomUUID();
    await client.query("INSERT INTO lukas_rueckrufe (id,kontakt_id,nummer,anlass,faellig_am,conversation_id) VALUES ($1,$2,$3,$4,$5,$6)",
      [key,id,normalize(contact.nummer),reason,at,ctx.conversationId && ctx.conversationId > 0 ? ctx.conversationId : null]);
    await client.query("COMMIT");
    record?.({kind:"callback",status:"scheduled",destination:"+"+normalize(contact.nummer),reference:key,due:at.toISOString()});
    return JSON.stringify({ id:key,status:"geplant",faellig_am:at.toISOString(),hinweis:localizedCopy.hinweisPlaneCallbackPermanentlyStoredNoCallHas });
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  finally { client.release(); }
}
export async function callbackStatus() {
  const { rows } = await pool.query("SELECT r.id, r.kontakt_id, r.faellig_am, r.status, r.ergebnis, r.anruf_id, r.updated_at, a.ergebnis AS anruf_status FROM lukas_rueckrufe r LEFT JOIN lukas_telefon_anrufe a ON a.kontext_id=r.anruf_id ORDER BY r.created_at DESC LIMIT 30");
  return rows;
}
export async function cancelCallback(id: string) {
  const { rows } = await pool.query("UPDATE lukas_rueckrufe SET status='storniert', updated_at=now() WHERE id=$1 AND status='geplant' RETURNING id,status", [id]);
  if (!rows.length) throw new Error(localizedCopy.cancelCallbackNotCancelledOrderMissingHas);
  return rows[0];
}
async function finish(id: string, status: string, message: string, callId?: string) {
  // Result and visible notification are atomic, including crash recovery.
  await pool.query(`WITH done AS (
    UPDATE lukas_rueckrufe SET status=$2, ergebnis=$3, anruf_id=$4, updated_at=now()
    WHERE id=$1 AND status='startet' RETURNING id
  ) INSERT INTO lukas_meldungen (betreff,text,dringend)
    SELECT 'Rückrufauftrag ' || id, $3, $2 <> 'gestartet' FROM done`, [id,status,message,callId ?? null]);
}
/** One batch, also used by integration tests with a fake dialer. */
export async function runCallbacks(dial = startCallWithStatus) {
  await pool.query(`WITH expired AS (
    UPDATE lukas_rueckrufe SET status=CASE WHEN status='startet' THEN 'unklar' ELSE 'verpasst' END,
      ergebnis=CASE WHEN status='startet' THEN 'Ausführung unterbrochen; Anbieterstatus prüfen. Keine automatische Wiederholung.' ELSE 'Rückruf mehr als 15 Minuten überfällig; nicht nachträglich angerufen.' END, updated_at=now()
    WHERE (status='startet' AND updated_at < now()-interval '2 minutes')
       OR (status='geplant' AND faellig_am < now()-interval '15 minutes') RETURNING id,ergebnis
  ) INSERT INTO lukas_meldungen (betreff,text,dringend) SELECT 'Rückrufauftrag '||id,ergebnis,true FROM expired`);
  // Emergency stop: nothing new starts. Failed entries are visible instead of surprising later.
  if (emergencyStopActive()) return;
  const { rows } = await pool.query<Job>(`UPDATE lukas_rueckrufe SET status='startet', updated_at=now()
    WHERE id IN (SELECT id FROM lukas_rueckrufe WHERE status='geplant' AND faellig_am<=now()
      ORDER BY faellig_am FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
  for (const row of rows) {
    try {
      // Permission and exact contact binding are checked again at execution time.
      const { rows: [contact] } = await pool.query("SELECT nummer,stufe,darf_angerufen_werden FROM lukas_telefon_nummern WHERE id=$1", [row.kontakt_id]);
      if (!contact || !contact.darf_angerufen_werden || contact.stufe === "gesperrt" || normalize(contact.nummer) !== row.nummer) {
        await finish(row.id,"blockiert",localizedCopy.executeCallbacksOffCallBackNotStartedContact); continue;
      }
      const phone="+"+row.nummer;
      const output=await withActionLedger("ruf_an",{nummer:phone,anlass:row.anlass},row.conversation_id??undefined,async ref=>{
        const linked=await pool.query(`UPDATE lukas_rueckrufe SET updated_at=now()
          WHERE id=$1 AND status='startet' AND nummer=$2 RETURNING id`,[row.id,row.nummer]);
        if(!linked.rowCount || emergencyStopActive())return JSON.stringify({status:"blocked",message:"Rückruf angehalten."});
        ref.assertLive();
        const {providerReference,destination,...visible}=await dial(phone,row.anlass,undefined,row.conversation_id??undefined);
        return JSON.stringify(visible);
      },undefined,undefined,undefined,{callback:row.id});
      const result=JSON.parse(output);
      await finish(row.id, result.status==="started"?"gestartet":result.status==="blocked"?"blockiert":"unklar",
        result.message??"Rückruf unklar. Anbieterstatus prüfen.",result.callId);
    } catch {
      // A network failure can occur AFTER the provider accepted the call.
      await finish(row.id,"unklar",localizedCopy.executeCallbacksOffCheckRecallExecutionNotConfirmed);
    }
  }
}
let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<void> | undefined;
export function startCallbacks() {
  if (timer) return;
  const tick = () => { if (!running) running = runCallbacks().catch(() => logger.error("Recall queue could not be processed")).finally(() => { running=undefined; }); };
  // Explicit user jobs must run even if unsolicited autonomous work is paused.
  timer=setInterval(tick,5000); timer.unref(); tick();
  logger.info("Call back queue active (5 seconds)");
}
export async function stopCallbacks() { if (timer) clearInterval(timer); timer=undefined; await running; }

// Preserve the existing module API for consumers.
export { callbackTime as rueckrufZeit };
export { scheduleCallback as planeRueckruf };
export { callbackStatus as rueckrufStatus };
export { cancelCallback as storniereRueckruf };
export { runCallbacks as fuehreRueckrufeAus };
export { startCallbacks as startRueckrufe };
export { stopCallbacks as stopRueckrufe };
