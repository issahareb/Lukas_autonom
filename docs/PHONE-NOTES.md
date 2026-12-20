# Phone inquiries and daily reports

## Keep personal calls out of the inbox

Open **Phone → Inquiries → Personal phone number** and enter your own number. Use international format with a country code. For example, the German formats `0151…`, `0049151…` and `+49151…` resolve to the same number. Save and check the displayed value. This preference applies to the whole Personal installation. An authenticated operator can remove or replace it.

- Future calls with that exact peer number skip inquiry creation, summary generation and inquiry email forwarding. Verified owner sessions also skip this flow. Withheld numbers cannot be matched.
- Existing matching inquiries disappear from search, counts, new daily inquiry totals and the agent's inquiry reader. Removing the preference reveals those earlier records again. Calls skipped while the preference was active have no inquiry to recover.
- This setting grants no tools, authentication or owner privileges. Caller ID alone is insufficient proof of identity. Calls, consent-based memory and recording settings remain separate. Existing reports, backups and previously sent emails stay unchanged. Save before starting your next call.
- The number is saved in PostgreSQL and included in operator exports. Apply migration `0026_phone_inbox` before updating the service.

## Manage inquiries

Select individual cards or all eligible entries on the current page (up to 50). Changing page, search or filter clears the selection. **Mark as handled** sets the existing completed status and retains notes. The status menu can reopen an inquiry. **Delete** permanently removes the selected inquiries and notes after confirmation. It leaves call history intact. If a selected record disappears, becomes private or is still processing, the batch makes no changes. Refresh before trying again.

For other SIP calls, Lukas records a concise note and any supported outcomes and next steps. Silent calls skip model inference. A failed or interrupted extraction is shown as incomplete. Raw transcripts are not stored in the inquiry table. The `lese_anfragen` tool can read eligible notes and customer inquiries. These sets can overlap. Explicit refusal clears the saved content on the next write. Email forwarding requires a completed customer inquiry, explicit permission and a configured recipient.

## Daily reports

A daily report summarizes database records for the previous calendar day in Berlin. The model-call count describes activity on that day. Generating the report itself uses no model. **Mark as read** closes the notification without sending a reply to the agent. The report remains available in the completed list. A report never authorizes an action.

## Local checks

- `npm run test -w @workspace/lukas-ui -- --maxWorkers=2`
- `npm run build:ui`
- From `artifacts/api-server`, run `node scripts/check-phone-enquiries.mjs` and `node scripts/check-phone-enquiry-routes.mjs`.
- From the repository root, run `node artifacts/api-server/scripts/check-daily-report-sql.mjs` with `ADMIN_DATABASE_URL` pointing to a disposable PostgreSQL instance. The test creates and drops its own database.
