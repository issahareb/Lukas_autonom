// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { searchEmails, readEmail, sendEmail, checkEmailSetup } from "./email";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { onlyOnce } from "./send-guard";
import { emailReservation } from "./email-envelope";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "email_send": {
      // The confirmation check is now completely in the policy gate at the top: either operator
      // confirms in the running train ("send this") or he shares in the dashboard. The previous
      // double check at this point has still blocked even after the dashboard approval was granted –
      // two approvals for a decision, which was simply annoying without any security gain.
      /*
       * A mail that goes out a second time after a network breakdown cannot be retrieved — and the
       * recipient is a third party, not an operator.
       */
      const an = String(input.to);
      const subjectValue = String(input.subject);
      const bodyValue = String(input.body);
      checkEmailSetup();
      const unknown = JSON.stringify({ status: "uncertain", reason: "Check SMTP acceptance before any resend." });
      try {
        const mail = emailReservation(an, subjectValue, bodyValue);
        const delivery = await onlyOnce("email", mail.key, () =>
          sendEmail(an, subjectValue, bodyValue,record), actionId, mail.legacy);
        if (delivery.uncertain) return unknown;
        if (delivery.wiederholung) return JSON.stringify({ status: "blocked", reason: "Duplicate. No new email was sent." });
        return String(delivery.ergebnis);
      } catch (error) {
        if ((error as {code?:string})?.code === "EDELIVERYUNKNOWN") {
          const detail=(error as Error).cause as {code?:string;acceptedCount?:number;rejectedCount?:number}|undefined;
          if(detail?.code==="EPARTIALDELIVERY") return JSON.stringify({
            status:"uncertain",state:"partial",acceptedCount:detail.acceptedCount,rejectedCount:detail.rejectedCount,
            reason:"Some recipients were accepted. Check the recipient list before retrying.",
          });
          return unknown;
        }
        throw error;
      }
    }
    case "email_read":
      return await readEmail(String(input.uid),input);
    case "email_search":
      return await searchEmails(
        typeof input.query === "string" ? input.query : "",
        typeof input.limit === "number" ? input.limit : 10,
        input,
      );
    default: throw Error("Unregistered module action");
  }
}
