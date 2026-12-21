# ClickSend SMS delivery

Personal installations can check previously accepted SMS messages from **Phone → SMS**.
The dashboard and the agent share the action ledger. The dashboard can look up a later carrier
report. The agent's original tool result still describes the initial submission.

## Read the status

| Dashboard state | Evidence | Next step |
|---|---|---|
| Accepted / pending | ClickSend acknowledged this single submission and supplied a message ID, or returned receipt code 200 | Wait for a later report. |
| Temporary network issue | Receipt code 300 | The carrier may retry the same SMS. Wait. |
| Delivery to handset confirmed | Verified receipt code 201 with no conflicting fields | The operator has delivery evidence. Reading remains unknown. |
| Delivery failed | Verified terminal report 301, including an unknown subscriber, unspecified failure or network timeout while delivering the message | Review the recipient and the provider account before considering a new message. |
| Delivery report inconclusive | The report describes an expired or missing receipt, or an unknown outcome | The phone may have received the message. Check with the recipient independently. |
| Conflicting reports | Contradictory terminal reports for the same accepted message | Resolve with the provider. The dashboard retains the conflict. |
| Submission rejected | The gateway rejected the send request | Check the number, sender settings and account. |
| Submission uncertain | An acknowledgement was missing or ambiguous | Check the action ledger and provider history. Do not retry on a timeout. |

**Check delivery** queries the provider for that SMS only. It never submits an SMS,
marks a provider receipt as read or resolves an action hold. The ordinary refresh button
reads the local database. A missing, unsupported or invalid response leaves the last
verified result intact. There is no periodic provider poll.

The stage of a timeout matters. A timeout during submission leaves the action on hold.
A timeout when checking a receipt preserves the previous result. A verified 301 carrier
report describing a network timeout while delivering a message is a delivery failure.
A missing or expired delivery receipt leaves the outcome open. A 301 response claiming
successful delivery in another field is inconsistent and cannot replace a saved result.
Silence alone never proves delivery or failure.

Older installations could store `fehlgeschlagen` after a lost connection. That label,
an HTTP server error or a throttling response leaves the submission uncertain. Only a
recognized rejection with no provider ID or receipt evidence supports **Submission
rejected**. A delivery check and an alert link apply only to the selected SMS. If a
different entry comes back, the dashboard asks you to reload. It never uses the other
entry as evidence for the selected message.

The SMS list, inbox and overview check the saved report each time they read it.
For a confirmed delivery or failure, the submission must have a unique provider ID,
the matching carrier code and plausible submission, report and verification times.
An incomplete record after a restore is inconclusive. The dashboard cannot repair
it by refreshing the page. A new **Check delivery** request can restore missing
timestamps from a matching provider report. If an ID is missing or shared by two
messages, the server refuses the lookup. Review the provider history separately.
The history and its linked alerts use the database clock to check future dates.
The time on the operator's phone does not establish when the carrier delivered a message.
An optional price on a submission provides no evidence of delivery.

An immediate rejection or uncertain submission creates an urgent notice when the
database is available. A failed, expired or conflicting delivery report creates a
notice with the saved status in the same transaction. The notification links to the
message even after it leaves the 50 newest entries. Repeated reports reuse the
existing notice. **Mark as read** closes only that notice. A newly verified failure
after an expired report, or a new conflict, raises a fresh notice if the earlier
one was closed. A duplicate of the same outcome remains acknowledged. Review the
current SMS status when an older notice is still open. A later report may have clarified it.

At startup and every five minutes, the action ledger checks for interrupted
submissions and missing alerts. If a submission has a stored link to the exact
SMS, this check can repair a missed warning after a crash or a database outage.
It preserves the action hold and any read acknowledgement. An interrupted action
without a message link keeps its generic warning. The recovery step never calls
ClickSend, infers a recipient from message text or submits another message.

Before committing a report, the server checks the stored message reference,
status code, delivery time, lookup time and notice link. It also checks the
contents of any newly created notice. If a database write is suppressed or
changed, the transaction rolls back and the lookup returns HTTP 503. Check the
same message again after the fault clears. This repeats only a receipt lookup.
The dashboard waits for an explicit acknowledgement before clearing an alert.

The server checks the stored links even for requests from older dashboards.
An SMS alert or an archived daily report can only be marked as read.
Sending an answer, confirming relevance or merging it with another notice
returns HTTP 409. Concurrent replies to an ordinary question preserve the first
accepted answer. The agent ignores legacy replies attached to system notices.

The [optional email worker](../operations/README.md#background-work) can forward urgent
notices when mail credentials, a background worker and `LUKAS_ALARM_EMAIL` are configured.
Each database can claim one batch of up to ten notifications every 30 minutes.
A claim means the worker reserved an attempt. A failed or uncertain send stays claimed. The SMS alert itself contains the local record number and
a generic instruction. The phone number, message text, gateway ID and raw error stay out
of the alert. Email delivery and immediate alert arrival are not guaranteed. Without a
receipt, L.U.K.A.S. cannot detect a downstream failure automatically.

## When a final report is missing

Set `LUKAS_SMS_REPORT_REMINDER_MINUTES=1440` on all Personal instances to request
one local reminder after 24 hours. Choose a whole number from 5 to 10080 minutes.
The feature is off by default. Missing, zero and invalid settings disable it.
No new process or provider request is needed.

The submission records the delay only when ClickSend accepts a new SMS. Earlier
messages keep their original delay, if any. Enabling this setting cannot schedule
messages sent while it was off. Removing the setting pauses the checks. Restoring
it resumes them for outstanding messages that already have a saved delay.

At startup and roughly every five minutes, the existing recovery check compares
the database clock with the submission time. An accepted SMS with no report or
only a temporary report (200 or 300) can trigger a single **Delivery pending**
notice in the dashboard and inbox. This notice stays out of the urgent email
queue. It does not record a failure, change an action hold, contact ClickSend
or submit anything. Use **Review SMS** to open the message and **Check delivery**
to request the latest report. Check the original submission before resending.

**Mark as read** dismisses the reminder. It does not suppress later evidence.
A verified delivery closes an open reminder automatically. A failed, expired
or conflicting report replaces it with a separate urgent alert. An old browser
tab cannot acknowledge that new alert by dismissing the reminder.

## Recognize an uncertain submission

A documented rejection such as `INVALID_RECIPIENT` on a consistent HTTP 400 response
leaves the normal five-minute guard in place. A bare HTTP error, a disconnected
client, a malformed response, contradictory IDs or statuses and an unexplained
provider error leave a hold until manual review. ClickSend's `THROTTLED` can
refer to an earlier identical message and also needs review. This extra caution
can require a manual check for an unfamiliar rejection code.
See [ClickSend application status codes](https://developers.clicksend.com/docs#application-status-codes).

The server checks the stored destination, text, action reference and fingerprint
before contacting the gateway. It verifies them again with the acknowledgement,
timestamp, message ID, price and status before recording an acceptance. No database
transaction remains open while the SMS submission waits for ClickSend.

## Resolve a timeout

Open **Overview** and look for **SMS submission uncertain** next to the emergency
stop. The row shows the action number and time. **SMS #…** opens the exact local
message, even when it is older than the newest 50 entries. The reference is the
one stored before dispatch. The dashboard does not infer a match from the
recipient, text or time. An interrupted or historical action may say **Unlinked SMS**.

Check the ClickSend history. Leave the hold in place if you cannot establish what
happened. Once you have reconciled that specific attempt, choose **Review hold**,
read the action and SMS numbers and confirm **Release hold**. Cancel keeps the
hold. Releasing it submits nothing. A later request could send the same message
again once the five-minute guard has expired. If the provider accepted the first
message, account for that fact before deciding whether another send is appropriate.
The stored SMS outcome remains unchanged.

API clients should request `GET /api/lukas/aktionen?status=unklar` with operator
authentication. For a reviewed `send_sms` action, post `{"reviewedSmsId":41}` to
`/api/lukas/aktionen/{id}/review-sms` using the **action** number in the path
and the actual **local SMS** number in the body. An unlinked legacy action
requires an explicit `{"reviewedSmsId":null}` after a manual review. A stale
reference, a missing field or the old generic review endpoint cannot release an
SMS. A 404 or 409 requires reloading the current actions. Other action types
continue to use `/api/lukas/aktionen/{id}/geklaert` without a body.

## What the assistant can say

A send acknowledgement supports wording such as “SMS accepted by provider”.
It cannot support “the customer received it” or “the customer read it”.
The English and German wording checks cover common claims, including an immediate
follow-up sentence and streamed responses. A second SMS or a change of topic can
make the reference ambiguous. The wording checks cannot resolve every sentence.

A confirmed delivery belongs to the message in the dashboard. The original tool
result and any historic answer remain unchanged. Even a confirmed delivery provides
no evidence that the recipient opened or read the SMS.

### Ask about a saved SMS in personal chat

Use the entry number from **Phone → SMS**, for example `Was SMS #41 delivered?`
or `/sms 41`. The shortcut also understands German, for example
`Ist SMS #41 angekommen?`. `Did my last SMS arrive?` refers to the latest
outgoing attempt across the personal installation, including an unresolved
attempt. An incoming reply has its own entry. An ambiguous question such
as `Was my SMS delivered?` asks for the entry number.

A matching question in the private dashboard chat reads the local database.
It does not contact the model or ClickSend, send a message, close an alert,
consume approval, retry a held action or replace an interrupted work journal.
The answer excludes the sender, recipient, message body and provider reference.
It goes into the conversation history with the question. A later model turn
can see that history. For a fresh provider lookup use **Phone → SMS → Check delivery**.

The local shortcut is deliberately narrow. It applies to standalone questions
with no selected attachments. Mixed instructions, quoted prompts, isolated
workspaces and other channels keep their usual routing. A previous tool list
or discovery cannot reintroduce the send tool for a recognized status query.
A rejected submission is reported as a failed submission. A delivery failure
requires separate delivery evidence.

## Setup

1. Apply the [database migrations](../../lib/db/migrations/README.md) using the normal release procedure.
   Migration `0033_sms_delivery` adds nullable fields and an index to `lukas_sms`.
   Existing SMS history, ambiguous submissions and duplicate provider IDs are retained.
   Historical submissions get no inferred delivery status. Migration `0035_sms_signal`
   adds a nullable, private hint for notifications that race the send response.
   Migration `0036_sms_action` adds a unique, nullable action reference to outbound
   records. Existing rows remain unlinked. Drain old workers before the upgrade.
2. Set `CLICKSEND_USERNAME` and `CLICKSEND_API_KEY` through the server's secret manager.
   Use the same ClickSend account that sent the messages. Keep keys out of browser code,
   chat, logs, screenshots and Git. Optional `CLICKSEND_SENDER` and
   `LUKAS_SMS_COUNTRY_CODE` take precedence over `CLICKSEND_ABSENDER` and
   `LUKAS_LAENDERVORWAHL`. Use an explicit prefix such as `+49` only when local numbers
   follow that national numbering plan. For other destinations use a full international number.
3. In ClickSend, open **Account Settings → Messaging Settings → Delivery Reports Rules**.
   Enable delivery reports for the account and make the reports available to the API
   (use the **POLL** action where required). Restart the application with the chosen
   settings. On an existing SMS with a provider reference, use **Check delivery**.
4. For automatic updates, generate a separate random secret such as 32 random bytes
   encoded in hexadecimal. Store it as `LUKAS_CLICKSEND_RECEIPT_TOKEN`. The token must
   contain 32–128 URL-safe letters, digits, underscores or hyphens. Keep it separate
   from the inbound token, dashboard token and provider key. Restart after changing it.
   Configure a **URL** rule for all delivery reports using HTTPS POST with `message_id`
   in a form or JSON body. Retain the original `custom_string` and `to` if available.
   They help identify in-flight submissions. Substitute the host and secret privately.

   ```text
   https://your-host.example/api/sms/delivery?token=<dedicated-receipt-token>
   ```

   Redact the entire query string at every proxy, monitor and log sink. If that is
   impractical, leave this optional URL rule disabled and use manual checks.
   Rotate the token in both systems after any exposure. Remove the URL rule and unset
   the token to disable the endpoint. The app does not change any ClickSend rules.
5. Keep the optional **inbound SMS** endpoint `/api/sms/eingehend` separate.
   Protect that route with its own `LUKAS_CLICKSEND_WEBHOOK_TOKEN`. An inbound message
   never proves delivery, releases a hold or authorizes an action.

## Receive a reply

For a two-way number, configure an inbound URL POST rule with a separate random
`LUKAS_CLICKSEND_WEBHOOK_TOKEN`. Use HTTPS, suppress query parameters in logs and
keep the token out of screenshots. Set it in the server's secret manager before
enabling the rule. Use the same token in ClickSend's private rule configuration.

```text
https://YOUR-HOST/api/sms/eingehend?token=YOUR-INBOUND-TOKEN
```

Include the sender, destination, body and the **reply's own** `message_id`. Several
replies may share the [original message ID](https://github.com/ClickSend/clicksend-nodejs-v2/blob/584f403bec9ad55c6d13e085c35f9902728b5d21/docs/InboundSms.md).
Two replies with the same text and different inbound IDs are separate messages.
No field in an incoming message changes an outgoing submission or its delivery status.

- With a matching token and a supported message ID, the server recognizes an
  exact repeat while the original row exists. The comparison covers the inbound
  ID, sender, destination and full trimmed message body. It stores a digest in
  the existing fingerprint column. An edited payload can result in a new entry.
  Retain the same fields and values on retries. The display limit stays at 2,000
  UTF-16 code units.
- The incoming SMS and its non-urgent owner notification commit together. Blocked
  senders appear in phone history only. An authenticated owner can open the SMS
  from the overview or inbox. **Mark as read** closes only that notice. Sender
  labels and message text remain untrusted. They cannot approve work or cause a reply.
- A storage failure on the identified path returns HTTP 503. Check the provider's
  retry settings. HTTP 401 means the configured token is missing or incorrect.
  Empty messages or messages without a sender are ignored.
- For compatibility, a deployment without the inbound token accepts unauthenticated
  messages. Without the token or a supported ID, the legacy endpoint acknowledges
  before storage and cannot reliably recognize repeats. Notifications may be
  grouped by sender. Protect the endpoint or disable it at your proxy if unused.

## Guarantees and limits

- A token authenticates a signal, not the contents of a delivery report. The server
  ignores posted status fields. It looks up an unambiguous accepted outgoing SMS,
  retrieves `GET /v3/sms/receipts/{message_id}` over authenticated HTTPS from
  `rest.clicksend.com`, checks the ID, outcome, timestamps and any supplied destination,
  message type and correlation string, then rechecks the local binding under a row lock.
  Late pending reports cannot erase a final state. A failed lookup can be checked manually.
- A report can arrive before the send acknowledgement. During the first minute,
  the service can retain a digest of the notification ID on one matching open
  submission. It verifies the report only after the accepted provider ID matches.
  If several sends could match, it leaves them alone. A callback arriving during
  a lookup can trigger one additional read per overlapping group in that process.
  No notification or receipt can authorize a send.
- A temporary HTTP 503 can mean the submission is still open, another read is
  finishing or the receipt is not yet available. Provider retries depend on its
  configuration. A crash or delayed report can still require a manual check.
  There is no background replay of early signals.
- The gateway's HTTP 200 indicates a successful HTTP request. The status inside the
  receipt carries the delivery evidence. A carrier report is not an independent audit or
  proof of reading. Provider support, account configuration, retention and carrier reporting vary.
- The five-minute guard compares the normalized number and trimmed message across
  dashboard and agent submissions, including historical source-specific fingerprints.
  The window begins with the local attempt and uses the database clock across workers. A separate unresolved action hold survives
  that window and a restart. Clearing it authorizes no send. Different text or another
  destination represents a different action. A missing database write or an older backup
  can leave incomplete evidence. Reconcile with the provider before resuming after data loss.
- The composer estimates GSM-7 septets and UTF-16 units. Extension characters can occupy
  two septets. The provider determines final segmentation and price. Neither status checks
  nor receipts change metering for a prior send. Provider terms apply.
- Use the authenticated `POST /api/lukas/sms/{id}/delivery` to check an existing local ID
  and `GET /api/lukas/sms?id={id}` to load it. The client never chooses a provider URL.
  See the [API specification](../../lib/api-spec/openapi.yaml) and
  [action evidence](ACTION-EVIDENCE.md) for scope.

## Offline verification

With a disposable loopback PostgreSQL server and `ADMIN_DATABASE_URL` configured for
the test harness, run these checks from the repository root.

```sh
node artifacts/api-server/bench/regression/sms-delivery.mjs
node artifacts/api-server/bench/regression/sms-submission.mjs
node artifacts/api-server/bench/regression/sms-submission-crash.mjs
node artifacts/api-server/bench/regression/sms-reminders.mjs
node artifacts/api-server/bench/regression/sms-inbound.mjs
node artifacts/api-server/bench/regression/sms-chat.mjs
node artifacts/api-server/bench/regression/automatic-notices.mjs
node artifacts/api-server/bench/regression/alert-batches.mjs
node artifacts/api-server/bench/regression/message-channel.mjs
node --import tsx artifacts/api-server/bench/regression/message-confirmation.mjs
node --test lib/db/parallel-deploy.test.mjs
npm --prefix artifacts/lukas-ui test -- src/pages/sms.test.tsx src/pages/notifications.test.tsx src/components/emergency-stop.test.tsx
```

The tests use synthetic messages, isolated PostgreSQL databases and simulated provider
responses. They cannot establish that a specific account or carrier delivers receipts.

[ClickSend delivery rules](https://help.clicksend.com/en/articles/42317-delivery-notifications-reports) ·
[Status codes](https://help.clicksend.com/en/articles/42318-sms-error-codes) ·
[Specific receipt lookup](https://github.com/ClickSend/clicksend-nodejs-v2/blob/584f403bec9ad55c6d13e085c35f9902728b5d21/docs/SmsApi.md#L1667-L1673) ·
[Receipt fields](https://github.com/ClickSend/clicksend-nodejs-v2/blob/584f403bec9ad55c6d13e085c35f9902728b5d21/docs/SmsReceipt.md#L8-L17)
