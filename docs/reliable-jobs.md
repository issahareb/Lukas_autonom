# Reliable orders – audit of 25.10.2026

Tested basis: `a889f51` (current main). Focus: the path from the phone job to GPT Live, backend delegation, tool selection and policy to the phone provider; also chat, learning results, database migrations, background break and the phone interface. No complete security audit of all integrations and no evidence of universal agent reliability.

## Specific findings and changes

- There was only immediate `ruf_an`, not a persistent time order. `save_memory` and `create_goal` You can't make a five-minute commitment. `plane_rueckruf`, `rueckruf_status`, `storniere_rueckruf`, its own PostgreSQL table and an execution service running every five seconds.
- Both tool and prompt selection did not reliably recognize “call me back” as a telephone job.
- The verified Owner Contact ID stuck in the language session, and is now passed on to the tool on the server side, and “me” is resolved; a mere claim of identity does not grant permission.
- Chat steps and emotional evaluation set normal tool returns to success, even if the return contained a rejection. A joint evaluation detects concrete Fehler-/Blockiert-/Unklar- results. It remains a heuristic for older free text tools.
- Work rules prioritize actual execution and confirmed results. The obsolete hosting reference and blanket guarantee of browser success have been removed. Model name and voice have not been changed as a replacement for infrastructure.

## Recall service behaviour

A job is only confirmed after successful database commit, it is independent of the original voice connection and the pause switch for unsolicited autonomous work, and a reload or restart does not lose it.

Clearly stored contacts with existing call sharing are allowed, the authorization and the unchanged number are checked again when executed, and new Kontakte/Berechtigungen are not created by the tool. A contact is allowed to have at most one planned or just starting order. A second order indicates the existing order, instead of being rebooked unnoticed. Absolute times require a time zone; relative minutes are calculated on the server side. Limit: 30 days in advance, at least one minute relative.

Multiple workers compete on PostgreSQL line blocks, and the claim persists before the external call, so a crash or lost provider response can mean “unclear”; no automatic dialing is made again. This does not guarantee one-time delivery to a telephone provider, and a crash between claim and dial can prevent a call; the open uncertainty is reported instead of risking a double call. Unclear starts after two minutes and plans overdue by more than 15 minutes are visibly marked.

After the dial-up attempt, the result is additionally under Messages. The telephone page shows call-back time, status, result and, if there is a call ID, the separate call status. Scheduled is not started; started is not accepted or successfully completed. Cancellation is only possible before the claim, and the cancellation button does not terminate a running connection.

## Tested

- Full `npm run typecheck`: backend check scripts and 128 frontend tests.
- API and UI production build successfully.
- `ADMIN_DATABASE_URL=… node lib/db/check-migrations.mjs`: Reinstall, upgrade, replay and partial status via the real deploy migration path; scheme matches Drizzle model.
- `BENCH_DATABASE_URL=… node scripts/check-callbacks.mjs` from api server: actual PostgreSQL, relative time exactly +300000 ms, no early start, parallel planning and execution without double call, cancellation, revocation, unclear provider response without repetition, overdue orders, crash recovery and execution through a new node process. The dialer is a dummy; no real number is called.
- Authenticated HTTP lookup and cancellation: without Token 401, known scheduled task cancelable, already started not cancelable incorrectly.
- Live tests check that only the confirmed owner contact ID arrives at the backend; public interlocutors keep an empty tool offer.
- UI test checks due date/status, authenticated cancellation and prevents accidental test calls.

## Remaining limits / decrease

This change creates the missing call-back infrastructure, and the specific old call was not reconstructed on its transcript, so it is not proof of the additional runtime errors that were present at the time.

Before a real acceptance call, owner recognition, contact sharing and provider configuration must be productive. The end-to-end test "Call as owner → order call back in five minutes → hang up → Phone rings → LUKAS speaks" is pending. No such success was claimed and no unsolicited real call was triggered.

Generally long tasks are not yet given a permanent job executor. Since the owner chat matching, already started tasks from confirmed incoming owner calls continue to run in the running process after hanging up and save results in the dashboard. Other backend delegations remain tied to their language session. Server restarts survive as executable jobs only persistent callbacks; owner working journals allow for verified recovery in the dashboard. Other time actions must be explicitly treated as not yet supported. The free text result heuristic does not replace structured results for each individual tool in the long term. The new migration is additive; a rollback of the code allows the table and stored orders to exist.

## Supplement 26.10.: Information on the owner's phone

The interface could read phone requests, but the agent toolbox lacked a database retrieval, and any incoming call was treated as a company receipt, including the shared owner. This gave owner sessions contradictory role hints.

What is new is the common, read-only tool `lese_anfragen` for private chat and owner phone, which delivers phone and website requests with source, time window, number, status and limited summaries. Default: last 30 days, all processing statuses, five entries; further pages and up to 90 days are possible. Rejected telephone transfers are excluded. Unexplained / failed evaluations are shown separately. Email and WhatsApp are other data sources; the result does not claim complete cross-channel mailbox information.

The owner test is now identical for the audible role description and backend tool sharing, and only after the existing server-side test does the voice session get private assistant mode. It then does not start customer request collection and receives no instructions to qualify a new customer. No contact details or access rights are changed due to spoken identity claims.

Tests: actual PostgreSQL queries including source, consent, time window, open evaluation, counting and pagination; database errors do not become an empty result. fremde/ungültige Owner contexts. Additional operating logs only name `ownerTools` and `businessReception`, no numbers or conversation content. in the last tested production start diagnosis of 24.10. the owner configuration was unique, private and enabled, which does not prove how a specific later call was assigned.

This addition is code with tested interfaces, not an already confirmed Modell-/Telefon-End-to-End-Erfolg. The productive unlock and the real owner call remain a separate acceptance step.

## Feedback on long phone jobs

The live delegation had no status feedback during the backend call, and their 120-second signal was valid only from the model call; a hanging setup of the private context before it could wait indefinitely. A written `session.commentary.append` was also not correlated with its provider confirmation.

For language sessions outside the confirmed incoming owner path, the time limit includes the entire job, including context and memory retrieval, and after eight and thirty seconds, the session can send an honest interlude to the language model. A brief attendance question is immediately given status context during work without triggering another backend job, and these messages are limited to one in five seconds at most. Delayed results after timeout or hang-up are no longer played; external actions begun may have taken place, so there is no automatic repetition, and uncertainty remains in the context of conversation.

Each response receives an event ID. Appropriate `session.commentary.appended` - Events measure delivery time; missing confirmations are logged after ten seconds. Content, keys and telephone numbers are not in these new diagnostic records, and all timers are cleaned up at the end of the session.

The phone configuration diagnosis now shows the voice actually selected for SIP, including `LUKAS_TELEFON_LIVE_VOICE`, instead of just the dashboard voice.

Tested with simulated live provider: hanging context, hanging backend, status question without second order, timeout before model launch, suppression of later results, passende/fremde/doppelte delivery confirmations and timer cleanup. The previous SIP, telephone media, telnyx and configuration tests pass. Full Typecheck with 128 UI tests and API production build successful. A new real Modell-/Telefon-Abnahmetest is still pending. An audible quality gain or the concrete cause of an earlier misfire is thus not proven.

API contract reviewed on 26.10.2026: https://developers.openai.com/api/docs/guides/live-delegation
