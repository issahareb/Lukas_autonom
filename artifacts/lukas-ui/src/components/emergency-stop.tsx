// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Keep the emergency stop on the home screen and the list of unresolved
// actions available for operator review. Only the server confirms a change.
import { apiMessage } from "@/lib/api-message";
import { useLanguage, useT } from "@/lib/i18n";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useCallback, useEffect, useState } from "react";
import { OctagonX, Play, CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type StopStatus = { aktiv: boolean; grund: string; geaendertAt: string | null; startsperre: string | null };
type Action = { id: number; werkzeug: string; ergebnis: string; createdAt: string; canCheckOrder?: boolean; smsId?: number | null };

function header(json = false): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { "Content-Type": "application/json" } : {}) };
}

function SmsHold({action, disabled, release}: {
  action: Action;
  disabled: boolean;
  release: () => void;
}) {
  const {t, locale} = useLanguage();
  const linked = Number.isSafeInteger(action.smsId) && Number(action.smsId) > 0 && Number(action.smsId) <= 2147483647;
  const known = action.smsId === null || linked;
  const when = new Date(action.createdAt);
  const time = Number.isFinite(when.getTime())
    ? when.toLocaleString(locale, {dateStyle:"medium", timeStyle:"medium"})
    : "";
  const identifier = t("Action #{id}", {id:action.id});
  const label = linked ? t("Review hold for SMS #{id}", {id:Number(action.smsId)})
    : t("Review SMS hold for action #{id}", {id:action.id});

  return (
    <li className="sms-hold">
      <div className="min-w-0 grow">
        <strong>{t("SMS submission uncertain")}</strong>
        <div className="text-xs">{identifier}{time && ` · ${time}`}</div>
      </div>
      {linked ? (
        <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={`${BASE}/telefon?sms=${action.smsId}`}>
          SMS #{action.smsId}
        </a>
      ) : <span>{known ? t("Unlinked SMS") : t("Reload the SMS entry before releasing the hold.")}</span>}
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button size="sm" className="min-h-11" variant="outline" aria-label={label} disabled={disabled || !known}>
            {t("Review hold")}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent className="max-w-[min(28rem,calc(100%-2rem))] rounded-2xl max-h-[85dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{linked ? t("Release the hold for SMS #{id}?", {id:Number(action.smsId)})
              : t("Release the SMS hold for action #{id}?", {id:action.id})}</AlertDialogTitle>
            <AlertDialogDescription>
              {identifier}{time && ` · ${time}`}
              <br /><br />
              {!linked && <>{t("No linked SMS. Match the action time against your sending history.")} </>}
              {t("First check whether ClickSend already sent the SMS. Releasing this hold sends no SMS. The same message could be sent again later.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction className="min-h-11" onClick={release} disabled={disabled || !known}>
              {t("Release hold")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export function EmergencyStop() {
  const t = useT();
  const [stopStatus, setStopStatus] = useState<StopStatus | null>(null);
  const [uncertain, setUncertain] = useState<Action[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [errorValue, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<number | null>(null);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, a] = await Promise.all([
        fetch(`${BASE}/api/lukas/notstopp`, { headers: header() }),
        fetch(`${BASE}/api/lukas/aktionen?status=unklar&limit=20`, { headers: header() }),
      ]);
      if (s.ok) setStopStatus(await s.json());
      if (a.ok) setUncertain(await a.json());
    } catch { /* Startseite bleibt nutzbar; der naechste Abgleich versucht es erneut. */ }
  }, []);
  useEffect(() => { void load(); const timer = setInterval(load, 30_000); return () => clearInterval(timer); }, [load]);

  const set = async (active: boolean) => {
    let reason = "";
    if (active) {
      const input = window.prompt(t("Stop actions that have external effects and pause autonomous runs. You can enter a reason below."), "");
      if (input === null) return;
      reason = input;
    }
    setBusy(true); setError("");
    try {
      const r = await fetch(`${BASE}/api/lukas/notstopp`, { method: "POST", headers: header(true), body: JSON.stringify({ aktiv: active, grund: reason }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || t("Could not save the change."));
      setStopStatus(data);
    } catch (err) { setError(err instanceof Error ? apiMessage(err.message, t) : t("Could not save the change.")); }
    finally { setBusy(false); }
  };

  const clarify = async (action: Action) => {
    const sms = action.werkzeug === "send_sms";
    if (reviewing || (sms && action.smsId === undefined)) return;
    setReviewing(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(`${BASE}/api/lukas/aktionen/${action.id}/${sms ? "review-sms" : "geklaert"}`, {
        method: "POST",
        headers: header(sms),
        ...(sms ? {body:JSON.stringify({reviewedSmsId:action.smsId})} : {}),
      });
      if (!r.ok || (sms && (await r.json())?.ok !== true)) throw new Error();
      setUncertain(rows => rows.filter(a => a.id !== action.id));
      if (sms) setNotice(t("SMS hold released. No SMS sent."));
    } catch { setError(t("Could not save the review.")); }
    finally { setReviewing(false); }
  };

  const checkStatus = async (id:number) => {
    if (stopStatus?.aktiv || checking !== null) return;
    setChecking(id);
    setNotice("");
    try {
      const r = await fetch(`${BASE}/api/lukas/aktionen/${id}/check-status`,{method:"POST",headers:header()});
      if (!r.ok) throw Error();
      const {status} = await r.json();
      if (status==="applied" || status==="absent") {
        setUncertain(rows=>rows.filter(a=>a.id!==id));
        setNotice(status==="applied" ? t("Order confirmed by the provider.") : t("Order was not placed. A retry requires approval."));
      } else {
        setNotice(status==="pending" ? t("Still unconfirmed. No order was repeated.") : t("Check the provider before marking this action as reviewed."));
        if (status!=="pending") await load();
      }
    } catch { setNotice(t("Provider status unavailable. No order was repeated.")); }
    finally { setChecking(null); }
  };

  if (!stopStatus) return null;
  return (
    <div className={"notstopp" + (stopStatus.aktiv ? " is-aktiv" : "")} role={stopStatus.aktiv ? "alert" : undefined}>
      {stopStatus.aktiv ? (
        <div className="notstopp-zeile">
          <OctagonX size={18} aria-hidden="true" />
          <p><strong>{t("Emergency stop is active.")}</strong> {t("Lukas blocks actions with external effects and does not start autonomous work.")}{stopStatus.grund && <> {t("Reason")} · {stopStatus.grund}</>}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => set(false)}><Play size={14} aria-hidden="true" /> {t("Release stop")}</Button>
        </div>
      ) : (
        <div className="notstopp-zeile">
          {stopStatus.startsperre && <p className="notstopp-hinweis">{t("Autonomous work is blocked")} · {stopStatus.startsperre}</p>}
          <Button size="sm" variant="ghost" className="notstopp-knopf" disabled={busy} onClick={() => set(true)} aria-label={t("Emergency stop for actions and autonomous work")}>
            <OctagonX size={14} aria-hidden="true" /> {t("Emergency stop")}
          </Button>
        </div>
      )}
      {uncertain.length > 0 && (
        <ul className="notstopp-unklar" aria-label={t("Actions with an uncertain outcome")}>
          {uncertain.map(a => a.werkzeug === "send_sms" ? (
            <SmsHold key={`${a.id}/${a.smsId}`} action={a} disabled={reviewing} release={() => clarify(a)} />
          ) : (
            <li key={a.id}>
              <CircleHelp size={15} aria-hidden="true" />
              <span><strong>{a.werkzeug}</strong> · {t("Outcome uncertain.")} {a.ergebnis.slice(0, 160)}</span>
              {a.canCheckOrder && !stopStatus.aktiv && <Button size="sm" variant="outline"
                disabled={checking !== null} onClick={() => checkStatus(a.id)}>{t("Check order status")}</Button>}
              <Button size="sm" variant="ghost" disabled={reviewing || checking===a.id} onClick={() => clarify(a)}>{t("Reviewed")}</Button>
            </li>
          ))}
        </ul>
      )}
      {errorValue && <p className="notstopp-hinweis" role="status">{t(errorValue)}</p>}
      {notice && <p className="notstopp-hinweis" role="status">{notice}</p>}
    </div>
  );
}

// Preserve the existing module API for consumers.
export { EmergencyStop as Notstopp };
