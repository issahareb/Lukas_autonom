// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from "react";
import { Check, CheckCheck, ChevronRight, Clock, FileCode2, Loader2, PenLine, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { labelForAgent } from "@/components/tool-steps";
import { useLanguage, useT } from "@/lib/i18n";
import { approvalLabel, approvalScope, offersTaskApproval, riskLabel } from "@/lib/approval-labels";
import { FIELD_LABELS, approvalPreview, approvalTarget, type ApprovalField } from "@/lib/approval-preview";
import "./approval-card.css";

export type Approval = {
  id: number;
  conversationId?: number | null;
  tool: string;
  riskTier: string;
  argumentsPreview: string;
  status?: "pending" | "allowed" | "denied" | "used" | "expired";
  createdAt?: string;
  decidedAt?: string | null;
  expiresAt: string;
  expired?: boolean;
};
export type ApprovalAction = "allow" | "allow-auftrag" | "deny";

const linked = (text: string) => text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
  /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part);

function Field({ field }: { field: ApprovalField }) {
  const t = useT();
  if (field.art === "datei") {
    const lines = field.wert.split("\n").length;
    return (
      <details className="freigabe-datei">
        <summary><FileCode2 size={15} aria-hidden="true" /><span>{field.name}</span><small>{lines === 1 ? t("1 line") : t("{n} lines", { n: lines })}</small><ChevronRight size={14} aria-hidden="true" /></summary>
        <pre>{field.wert}</pre>
      </details>
    );
  }
  const name = Object.hasOwn(FIELD_LABELS, field.name) ? t(FIELD_LABELS[field.name]) : field.name;
  return (
    <div className="freigabe-feld" data-art={field.art}>
      <dt>{name}</dt>
      <dd>{field.art === "code" ? <pre>{field.wert}</pre> : field.wert || "—"}</dd>
    </div>
  );
}

/** The action in readable form. Used wherever a person decides about it. */
export function ApprovalDetails({ tool, preview: source }: { tool: string; preview: string }) {
  const t = useT();
  const preview = useMemo(() => approvalPreview(tool, source), [tool, source]);
  return (
    <div className="freigabe-inhalt" data-form={preview.form}>
      {preview.dienst && <p className="freigabe-dienst">{t("Runs on")} {preview.dienst}</p>}
      {preview.text !== undefined && <p className="freigabe-text">{linked(preview.text)}</p>}
      {preview.felder.length > 0 && <dl>{preview.felder.map((field, i) => <Field key={i} field={field} />)}</dl>}
      {preview.text === undefined && (
        <details className="freigabe-original">
          <summary>{t("Original data")}</summary>
          <pre>{source}</pre>
        </details>
      )}
    </div>
  );
}

export function ApprovalTitle({ tool, riskTier, preview: source, expiresAt }: { tool: string; riskTier: string; preview: string; expiresAt?: string }) {
  const { t, locale } = useLanguage();
  const { label, icon: Icon } = labelForAgent(tool, t, "request");
  const target = useMemo(() => approvalTarget(approvalPreview(tool, source)), [tool, source]);
  return (
    <div className="freigabe-kopf">
      <span className="freigabe-zeichen" aria-hidden="true"><Icon size={18} /></span>
      <div>
        <h3>{label}{target && <span> · {target}</span>}</h3>
        <p>
          <span className="freigabe-risiko" data-stufe={riskTier}>{riskLabel(riskTier, t)}</span>
          {expiresAt && <span><Clock size={12} aria-hidden="true" /> {t("Expires at #2")} {new Date(expiresAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZoneName: "short" })}</span>}
          <code>{tool}</code>
        </p>
      </div>
    </div>
  );
}

export function ApprovalButtons({ approval, feed = false, busy, disabled, onDecide, onChange }: {
  approval: Approval;
  feed?: boolean;
  /** This card is being saved. */
  busy?: boolean;
  disabled?: boolean;
  onDecide: (action: ApprovalAction) => void;
  onChange?: () => void;
}) {
  const t = useT();
  const forTask = offersTaskApproval(approval, feed);
  return (
    <>
      <div className="freigabe-knoepfe">
        <Button size="sm" disabled={disabled} onClick={() => onDecide("allow")}>{busy ? <Loader2 className="animate-spin" /> : <Check />} {t("Allow once")}</Button>
        {forTask && <Button size="sm" variant="secondary" disabled={disabled} title={approvalScope(t)} onClick={() => onDecide("allow-auftrag")}><CheckCheck /> {t("Allow for this task")}</Button>}
        {onChange && <Button size="sm" variant="secondary" disabled={disabled} onClick={onChange}><PenLine /> {t("Change draft")}</Button>}
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => onDecide("deny")}><X /> {t("Deny")}</Button>
      </div>
      {forTask && <p className="freigabe-hinweis">{approvalScope(t)}</p>}
    </>
  );
}

/** A request inside the conversation it belongs to. Once decided it shrinks to a single line. */
export function ChatApproval({ approval, onDecide, onChange }: {
  approval: Approval;
  onDecide: (approval: Approval, action: ApprovalAction) => Promise<boolean>;
  onChange: (approval: Approval) => void;
}) {
  const { t, locale } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const status = approval.expired && approval.status === "pending" ? "expired" : approval.status ?? "pending";
  const decide = async (action: ApprovalAction) => {
    if (busy) return false;
    setBusy(true); setFailed(false);
    const saved = await onDecide(approval, action);
    setBusy(false); setFailed(!saved);
    return saved;
  };

  if (status !== "pending") {
    const { label } = labelForAgent(approval.tool, t, "request");
    const at = approval.decidedAt ?? approval.expiresAt;
    return (
      <details className="freigabe-erledigt" data-status={status} data-testid={`chat-approval-${approval.id}`}>
        <summary>
          {status === "denied" ? <X size={14} aria-hidden="true" /> : status === "expired" ? <Clock size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          <span>{label}</span><small>{approvalLabel(status, t)} · {new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</small>
          <ChevronRight size={14} aria-hidden="true" />
        </summary>
        <ApprovalDetails tool={approval.tool} preview={approval.argumentsPreview} />
      </details>
    );
  }
  const draft = approval.tool === "email_send" || approval.tool === "send_sms";
  return (
    <section className="freigabe-karte" data-testid={`chat-approval-${approval.id}`} aria-label={t("Approval needed")}>
      <p className="freigabe-frage">{t("Lukas is waiting for your approval")}</p>
      <ApprovalTitle tool={approval.tool} riskTier={approval.riskTier} preview={approval.argumentsPreview} expiresAt={approval.expiresAt} />
      <ApprovalDetails tool={approval.tool} preview={approval.argumentsPreview} />
      <ApprovalButtons approval={approval} busy={busy} disabled={busy} onDecide={action => void decide(action)}
        onChange={draft ? () => void decide("deny").then(saved => { if (saved) onChange(approval); }) : undefined} />
      {failed && <p role="alert" className="freigabe-fehler">{t("Decision unconfirmed. Check the current status before trying again.")}</p>}
    </section>
  );
}
