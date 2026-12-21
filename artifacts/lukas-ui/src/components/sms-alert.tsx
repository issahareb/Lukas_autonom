// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { BASE } from "@/lib/lukas-api";

/** Only render a link if the API verified the notice against an SMS row. */
export function SmsAlert({ smsId, smsStatus }: { smsId: number; smsStatus?: string | null }) {
  const t = useT();
  const status = () => {
    switch (smsStatus) {
      case "incoming":
        return t("Incoming SMS");
      case "pending":
        return t("Delivery pending · No final report from ClickSend yet");
      case "failed":
        return t("Delivery failed");
      case "rejected":
        return t("Submission rejected");
      case "unconfirmed":
        return t("Delivery report inconclusive · Check with ClickSend");
      case "uncertain":
        return t("Submission uncertain · Check the action ledger before sending again");
      case "conflict":
        return t("Conflicting reports · Check with ClickSend");
      case "delivered":
        return t("Delivery to handset confirmed");
      default:
        return t("SMS alert. No reply needed.");
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3">
      <strong className="text-sm font-medium">{status()}</strong>
      <a
        className="inline-flex min-h-10 items-center text-sm font-medium underline underline-offset-4"
        href={`${BASE}/telefon?sms=${smsId}`}
      >
        {t("Review SMS")}
      </a>
    </div>
  );
}
