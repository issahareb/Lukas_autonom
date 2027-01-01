// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/i18n";
import { api } from "@/lib/lukas-api";
import { labelForAgent } from "./tool-steps";
import { Button } from "./ui/button";

type Review = {
  id: number; conversation: number; tool: string; createdAt: string; revision: string; smsId: number | null;
};
type Outcome = "done" | "absent";
type Receipt = { id: number; conversation: number; outcome: Outcome };

function ReviewCard({ row, disabled, submit }: {
  row: Review; disabled: boolean; submit: (outcome: Outcome) => void;
}) {
  const { t, locale } = useLanguage();
  const [choice, choose] = useState<Outcome | "later" | null>(null);
  return (
    <fieldset disabled={disabled} className="min-w-0 max-w-lg space-y-3 rounded-2xl border bg-card p-4 text-sm">
      <div>
        <div className="font-semibold">{labelForAgent(row.tool, t, "request").label}</div>
        <div className="text-xs text-muted-foreground">
          {t("Action #{id}", { id: row.id })} · {new Date(row.createdAt).toLocaleString(locale)}
        </div>
      </div>
      {choice === "later" ? (
        <Button className="min-h-11" variant="outline" onClick={() => choose(null)}>{t("Review open action")}</Button>
      ) : choice ? (
        <>
          <p>{t("This releases the hold. Nothing runs now. A later repeat will be possible.")}</p>
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" onClick={() => { submit(choice); choose(null); }}>
              {choice === "done" ? t("Confirm it happened") : t("Confirm it did not happen")}
            </Button>
            <Button className="min-h-11" variant="ghost" onClick={() => choose(null)}>{t("Cancel")}</Button>
          </div>
        </>
      ) : (
        <>
          {row.tool === "send_sms" && <p>{row.smsId
            ? t("Check SMS #{id} with the provider.", { id: row.smsId })
            : t("Check the provider’s sending history.")}</p>}
          <p>{t("Did this action take effect? Check the result first. Approval alone is not proof.")}</p>
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" variant="outline" onClick={() => choose("done")}>{t("Already happened")}</Button>
            <Button className="min-h-11" variant="outline" onClick={() => choose("absent")}>{t("Definitely did not happen")}</Button>
            <Button className="min-h-11" variant="ghost" onClick={() => choose("later")}>{t("Still unclear")}</Button>
          </div>
        </>
      )}
    </fieldset>
  );
}

// Mounted with the conversation as key. A review has no chat-send or approval callback.
export function ChatActionReviews({ conversation, busy, onVisible }: {
  conversation: number; busy: boolean; onVisible?: () => void;
}) {
  const { t } = useLanguage();
  const path = "/lukas/aktionen/chat/" + conversation;
  const [rows, setRows] = useState<Review[]>([]);
  const [refresh, reload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<number | "failed" | null>(null);
  const pending = useRef(false);
  const visible = useRef(onVisible);
  visible.current = onVisible;
  useEffect(() => { if (rows.length) visible.current?.(); }, [rows.length]);
  useEffect(() => {
    if (busy || saving) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api<Review[]>(path, { signal }).then(list => {
      if (!signal.aborted && Array.isArray(list)) {
        setRows(list.filter(r => r.conversation === conversation && Number.isSafeInteger(r.id) && r.id > 0 && r.revision));
      }
    }).catch(() => { /* An older server may not offer review cards. Never infer success. */ });
    const resume = () => reload(n => n + 1);
    window.addEventListener("focus", resume);
    return () => { controller.abort(); window.removeEventListener("focus", resume); };
  }, [path, conversation, refresh, busy, saving]);

  async function submit(row: Review, outcome: Outcome) {
    if (busy || pending.current || row.conversation !== conversation) return;
    pending.current = true;
    setSaving(true);
    setNotice(null);
    try {
      const result = await api<Receipt>(path + "/" + row.id, { body: {
        tool: row.tool, revision: row.revision, outcome,
        ...(row.tool === "send_sms" ? { reviewedSmsId: row.smsId } : {}),
      } });
      if (result.id !== row.id || result.conversation !== conversation || result.outcome !== outcome) throw new Error();
      setRows(old => old.filter(r => r.id !== row.id));
      setNotice(row.id);
    } catch {
      setNotice("failed");
    } finally {
      pending.current = false;
      setSaving(false);
      reload(n => n + 1);
    }
  }

  return <>
    {rows.map(row => <ReviewCard key={row.id + ":" + row.revision + ":" + row.smsId} row={row}
      disabled={busy || saving} submit={outcome => void submit(row, outcome)} />)}
    {notice === "failed" ? <p role="alert">{t("Review not confirmed. Check the current status.")}</p>
      : notice && <p role="status">{t("Action #{id} reviewed. Nothing was repeated.", { id: notice })}</p>}
  </>;
}
