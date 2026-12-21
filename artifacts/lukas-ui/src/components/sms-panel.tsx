// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useCallback, useLayoutEffect, useRef } from "react";
import { CheckCheck, MessageSquare, RefreshCw, Send, TriangleAlert } from "lucide-react";
import { displaySmsReceipt, isSmsRefusal, smsSize, validSmsReference } from "@workspace/lukas-core/sms";
import { useSprache as useLanguage, useT } from "@/lib/i18n";
import { apiMessage } from "@/lib/api-message";
import { BASE, authHeaders } from "@/lib/lukas-api";
import { Button } from "./ui/button";

type SmsLine = {
  id: number;
  nummer: string;
  text: string;
  richtung: string;
  quelle: string;
  status: string;
  createdAt: string;
  anbieterId?: string | null;
  deliveryState?: string | null;
  deliveryCode?: number | null;
  deliveryAt?: string | null;
  deliveryCheckedAt?: string | null;
};

const endpoint = `${BASE}/api/lukas/sms`;
const uncertainty = "Submission uncertain · Check the action ledger before sending again";
const pending = "Accepted by ClickSend · Delivery pending";
const checkError = "Could not verify delivery. The previous status is unchanged.";

function statusOf(line: SmsLine, t: ReturnType<typeof useT>) {
  if (line.richtung === "rein") return { label: t("Incoming SMS") };
  if (line.richtung !== "raus") return { label: t(uncertainty), warning: true };
  if (line.status !== "SUCCESS") {
    const rejected = isSmsRefusal(line.status, line.anbieterId != null, line);
    return { label: rejected ? t("Submission rejected") : t(uncertainty), warning: true };
  }
  switch (displaySmsReceipt(line.anbieterId, line)) {
    case "delivered":
      return { label: t("Delivery to handset confirmed"), delivered: true };
    case "failed":
      return { label: t("Delivery failed"), warning: true };
    case "unconfirmed":
      return { label: t("Delivery report inconclusive · Check with ClickSend"), warning: true };
    case "conflict":
      return { label: t("Conflicting reports · Check with ClickSend"), warning: true };
    case "pending":
      if (line.deliveryCode === 300)
        return { label: t("Temporary network issue · ClickSend may retry"), warning: true };
  }
  return { label: validSmsReference(line.anbieterId) ? t(pending) : t("Submission accepted · Delivery unconfirmed") };
}

type Props = {
  nummern: { id: number; name: string; nummer: string }[];
  selectedId?: number;
  onShowRecent?: () => void;
};

export function SmsArea({ nummern: contacts, selectedId, onShowRecent }: Props) {
  const { t, locale } = useLanguage();
  const [recipient, setRecipient] = useState("");
  const [text, setText] = useState("");
  const [lines, setLines] = useState<SmsLine[]>([]);
  const [ready, setReady] = useState<boolean>();
  const [webhook, setWebhook] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<number>();
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [refreshError, setRefreshError] = useState(false);
  const [checkMessage, setCheckMessage] = useState<{ id: number; message: string }>();
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const result = await fetch(endpoint + (selectedId ? "?id=" + selectedId : ""), {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (!result.ok) throw new Error();
      const data = await result.json();
      if (!Array.isArray(data.nachrichten)) throw new Error();
      // A linked alert may refer to a message outside the recent list.
      // An older API or stale response must never put another SMS under its ID.
      if (selectedId != null && (data.nachrichten.length > 1 ||
        (data.nachrichten.length === 1 && data.nachrichten[0]?.id !== selectedId))) throw new Error();
      if (current === sequence.current) {
        setLines(data.nachrichten);
        setReady(data.bereit === true);
        setWebhook(data.deliveryWebhookConfigured === true);
        setRefreshError(false);
      }
    } catch {
      if (current === sequence.current) setRefreshError(true);
    }
  }, [selectedId]);

  useLayoutEffect(() => {
    setLines([]);
    setRefreshError(false);
    setReady(undefined);
    setCheckMessage(undefined);
    void load();
    return () => {
      sequence.current++;
    };
  }, [load]);

  async function check(id: number) {
    if (checking || busy) return;
    const view = sequence.current;
    setChecking(id);
    setCheckMessage(undefined);
    try {
      const response = await fetch(`${endpoint}/${id}/delivery`, { method: "POST", headers: authHeaders() });
      const { result } = await response.json();
      if (view !== sequence.current) return;
      if (!response.ok || !["recorded", "unchanged", "no-report"].includes(result)) throw new Error();
      if (result !== "recorded") {
        setCheckMessage({
          id,
          message:
            result === "no-report"
              ? t("No receipt available. This check did not send an SMS.")
              : t("Status unchanged. This check did not send an SMS."),
        });
      }
      await load();
    } catch {
      if (view === sequence.current) setCheckMessage({ id, message: t(checkError) });
    } finally {
      setChecking(undefined);
    }
  }

  const draft = text.trim();
  const { unicode, parts } = smsSize(draft);
  async function send() {
    if (!recipient.trim() || !draft || busy || checking || !ready || draft.length > 1200) return;
    const view = sequence.current;
    setBusy(true);
    setError("");
    setInfo("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ an: recipient, text: draft }),
      });
      const result = await response.json();
      if (result.wiederholung === true) {
        setInfo(t("Duplicate blocked. No additional SMS was sent."));
      } else if (response.status === 400 && typeof result.error === "string") {
        setError(apiMessage(result.error, t));
      } else if (
        response.ok &&
        result.ok === true &&
        result.status === "SUCCESS" &&
        validSmsReference(result.reference)
      ) {
        setInfo(t(pending) + (result.preis ? " · " + result.preis : ""));
        setText("");
      } else if (
        response.status === 502 &&
        result.ok === false &&
        isSmsRefusal(result.status, result.reference != null || result.anbieterId != null, result)
      ) {
        setError(t("Submission rejected"));
      } else {
        setError(t(uncertainty));
      }
    } catch {
      setError(t(uncertainty));
    } finally {
      if (view === sequence.current) await load();
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      {!selectedId && (
        <div className="card-soft min-w-0 space-y-3 p-4">
          <h2 className="flex items-center gap-2 font-medium">
            <MessageSquare className="size-4" />
            {t("Write SMS")}
          </h2>
          {ready === false && (
            <div className="rounded-2xl bg-[var(--warn-soft)] p-3 text-sm [overflow-wrap:anywhere]">
              <p className="font-medium text-[color:var(--warn)]">{t("No credentials yet")}</p>
              <p>
                {t("Set")} <code>CLICKSEND_USERNAME</code> {t("and")} <code>CLICKSEND_API_KEY</code>
                {t(", optionally")} <code>CLICKSEND_SENDER</code> {t("as the visible sender.")}
              </p>
            </div>
          )}
          <input
            type="tel"
            aria-label={t("Phone number")}
            value={recipient}
            disabled={busy}
            onChange={(event) => setRecipient(event.target.value)}
            list="sms-contacts"
            placeholder="+49…"
            className="h-11 w-full rounded-full bg-muted/60 px-4 font-mono text-base"
          />
          <datalist id="sms-contacts">
            {contacts.map((contact) => (
              <option key={contact.id} value={contact.nummer ? "+" + contact.nummer.replace(/^\+/, "") : ""}>
                {contact.name || contact.nummer}
              </option>
            ))}
          </datalist>
          <textarea
            aria-label={t("SMS text")}
            value={text}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            rows={3}
            placeholder={t("Keep your text message short and direct.")}
            className="w-full resize-none rounded-2xl bg-muted/60 px-4 py-2.5 text-base"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 text-xs text-muted-foreground" aria-live="polite">
              {Array.from(draft).length} {t("characters")}
              {parts > 0 && (
                <>
                  {" "}
                  · <span className={parts > 1 ? "text-[color:var(--warn)]" : ""}>{parts} SMS</span>
                </>
              )}
              {unicode && <p>{t("Unicode · 70 units, or 67 per SMS for multiple parts")}</p>}
            </div>
            <Button
              type="button"
              className="gap-2"
              onClick={send}
              disabled={!ready || busy || !!checking || !recipient.trim() || !draft || draft.length > 1200}
            >
              <Send className="size-4" />
              {t("Send")}
            </Button>
          </div>
          {draft.length > 1200 && (
            <p role="alert" className="text-sm text-[color:var(--bad)]">
              {t("SMS too long. Shorten it to 1,200 characters.")}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-[color:var(--bad)] [overflow-wrap:anywhere]">
              {error}
            </p>
          )}
          {info && (
            <p role="status" className="text-sm">
              {info}
            </p>
          )}
        </div>
      )}

      <section className="min-w-0 space-y-2" aria-live="polite">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-medium">{selectedId ? "SMS #" + selectedId : t("Recent SMS")}</h2>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 gap-1"
            aria-label={t("Refresh SMS history")}
            disabled={busy || !!checking}
            onClick={() => void load()}
          >
            <RefreshCw className="size-4" />
            {t("Refresh")}
          </Button>
        </div>
        {refreshError && (
          <p role="alert" className="text-sm text-[color:var(--warn)]">
            {t("Could not refresh SMS history. Reload to see changes.")}
          </p>
        )}
        {selectedId && ready !== undefined && !lines.length && !refreshError && <p>{t("SMS not found.")}</p>}
        {(expanded ? lines : lines.slice(0, 8)).map((line) => {
          const status = statusOf(line, t);
          const canCheck = ready && line.richtung === "raus" && line.status === "SUCCESS" && validSmsReference(line.anbieterId);
          return (
            <article
              key={line.id}
              className="card-soft min-w-0 space-y-2 p-3 text-sm [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-mono font-medium">
                  {/^\d+$/.test(line.nummer) ? "+" + line.nummer : line.nummer}
                </span>
                <time className="text-xs text-muted-foreground" dateTime={line.createdAt}>
                  {new Date(line.createdAt).toLocaleString(locale)}
                </time>
              </div>
              {(!selectedId || line.quelle === "lukas") && (
                <div className="text-xs text-muted-foreground">
                  {!selectedId && <>SMS #{line.id}</>}
                  {line.quelle === "lukas" && (selectedId ? "" : " · ") + t("from Lukas")}
                </div>
              )}
              <p className="max-h-44 overflow-y-auto whitespace-pre-wrap">{line.text}</p>
              <div
                className={
                  "flex items-start gap-1.5 font-medium " +
                  (status.warning
                    ? "text-[color:var(--warn)]"
                    : status.delivered
                      ? "text-[color:var(--ok)]"
                      : "")
                }
              >
                {status.delivered ? (
                  <CheckCheck className="mt-0.5 size-4 shrink-0" />
                ) : status.warning ? (
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                ) : null}
                <span>{status.label}</span>
              </div>
              {line.deliveryAt && Number.isFinite(Date.parse(line.deliveryAt)) && (
                <p className="text-xs text-muted-foreground">
                  {t("Delivery report from {date}", {
                    date: new Date(line.deliveryAt).toLocaleString(locale),
                  })}
                </p>
              )}
              {canCheck && (
                <Button
                  variant="outline"
                  type="button"
                  disabled={busy || !!checking}
                  className="min-h-10 max-w-full"
                  onClick={() => void check(line.id)}
                >
                  {checking === line.id ? t("Checking …") : t("Check delivery")}
                </Button>
              )}
              {checkMessage?.id === line.id && (
                <p role="status" className="text-xs">
                  {checkMessage.message}
                </p>
              )}
            </article>
          );
        })}
        {!expanded && lines.length > 8 && (
          <Button variant="outline" onClick={() => setExpanded(true)}>
            {t("Show all {n} messages", { n: lines.length })}
          </Button>
        )}
        {ready && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("Status checks never send an SMS. Delivery does not confirm a message was read.")}{" "}
            {!webhook && t("Set up ClickSend delivery reports for automatic updates.")}
          </p>
        )}
        {selectedId && (
          <Button variant="outline" onClick={onShowRecent} disabled={!!checking}>
            {t("Show recent messages")}
          </Button>
        )}
      </section>
    </div>
  );
}
