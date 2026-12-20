# Owner access on the phone

Private dashboard access and public calls remain separate, and an explicitly configured owner contact can use the Lukas backend with the existing tools, such as `github_read_path` for their own code in `Lukas_autonom`, in the incoming call.

## Configuration

1. `LUKAS_TELEFON_OWNER_CONTACT_LOOKUP` is used exclusively for reading diagnostics: searching for the exact contact name stored, rejecting ambiguities and logging only contact ID, level and configuration status.
2. Configure the confirmed ID in `LUKAS_TELEFON_OWNER_CONTACT_ID`. The contact must be on `privat` in the dashboard.
3. The acceptance checks the signed incoming telephone context, the exact number assignment to the contact and its ID. Public, blocked, outgoing and unallocated calls do not receive owner tools. The Live Manager checks the internal approval and the configured ID again.

`LUKAS_TELEFON_STRENG=true` prevents authorization for incoming calls. The existing owner decision omits this switch by default: provider signatures secure delivery but do not authenticate the person behind a phone number. Access is still based on the number assignment chosen by the owner. Names from SIP headers or call statements cannot grant rights. Changes to the number of the configured contact are therefore changes to this access rule.

The existing tool policy remains effective. The unlocking of the telephone tools does not start any background runs and does not change any autonomy break. Concrete tasks are delegated to the backend; results are confirmed only after the tool result.

## Start of the conversation and check

The private system context is loaded only at a backend task and does not block acceptance. The greeting is requested once in German with an explicit immediate start.

Logs distinguish between greeting sent, associated provider confirmation and first Audio-/Text-Ereignisse. They do not contain conversation content. A confirmation does not prove an audible output on the phone. The start diagnosis also checks whether the configured GitHub access can read a real source file from the running branch.

## Company knowledge and telephone number formats

The incoming language context contains the company knowledge marked as public (Settings → Company knowledge) and the fixed copyright notice. Public company data does not require owner approval; private memories remain separate. The number processing standardizes German domestic numbers with +49 and 0049. Existing contacts are not automatically migrated or unlocked. In the dashboard, the current number, private contact level and configured owner ID must match.

A private contact and the owner ID are separate settings, and another contact with a similar name or an oral claim of identity is not enough.

## Current website indicators

`lese_website_kennzahlen` is available in private chat and in the server-side confirmed owner call via the same agent path. The tool selection detects viewing numbers, page views, visitor numbers, scroll depth, dwell time and analytics. Other formulations can load the tool through Discovery.

Support is provided for domains from `LUKAS_WEBSITES` (own measurement) and `LUKAS_WEBSITES_EXTERN` (third-party evaluation, only reading). The standard is the last seven days until retrieval. Own pages support 1, 7, 30 and 90 days, external 7, 30, 90 and 180 days. A day denotes a rolling 24-hour window, not an exact calendar day, output with retrieval time and time period; page views, sessions and saved bookings remain separate metrics.

Own pages use the same aggregated SQL summary as the dashboard, while external pages use the exact same validated retrieval with a fixed target and server-side read token as the dashesboard proxy. Errors and incomplete answers are not shown as zero, and public callers do not receive private tool rights.

`check-website-metrics.mjs` checks selection, discovery, time periods, fresh retrievals, Nullwerte/Fehler and separation of bookings and form sessions. The integration run also runs the real PostgreSQL query with rolled-back test events. SIP regression checks the sharing of the website question to the common backend for owner and locked sessions, simulating the model and SIP provider, and not replacing a real call.

## Full chat tool range for incoming owner calls

The owner path uses the regular `runLukasTurn` without a tool or system prompt replacement. task, private reminders, prompt modules, model routing, discovery and tool policy are set up per turn as for a dashboard task. There is no telephone positive list of individual abilities. Activation requires an incoming direction in the live manager; outgoing conversations are not granted rights even with a suitable contact ID.

The first delegated task will be a private dashboard conversation, where owner jobs, full responses and limited tool vouchers will be stored. The same positive conversation ID carries approvals, code suggestions, Browser-/Code-Sitzungen, and the permanent working journal. Express new call destinations use the same one-time, targeted approval parser as dashboard chat. Only the current transcribed owner words grant this approval, not archives or model metadata.

Owner orders that have already been started will continue with the regular work budget even after the end of a call; the previous two-minute telephone timeout does not apply to these orders. Results appear in the dashboard, after placing no audio output. Unstarted waiting orders are discarded at the end of the call. An explicit “stop” during the call or the stop button of the same dashboard conversation ends further work; external effects that have already begun cannot be undone. When server restarts, the current orders are canceled and existing journal documents can be checked and resumed via “next” in the dashboard.

Controlled tests compare 16 task families with the actual dashboard and owner backend and canonical tool catalog. Further tests will check topic change, discovery, parallel read calls, personal approvals, persistence before execution, stopping, hanging up, and failed storage. The PostgreSQL integration run checks real dashboard messages, tool vouchers and conversation-based approvals, simulating model, phone and other external effects; a real call is a separate acceptance.
