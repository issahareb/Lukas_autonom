# Owner access on the phone

The **personal number** in the enquiries inbox helps separate personal calls
from customer enquiries. Saving it does not grant access to the owner's
private context or tools.

Owner access is a separate, optional feature. It can expose the same tools
used in an authenticated dashboard conversation, including private repository
reads. For example, an authorized caller could use `github_read_path` to read
files in `Lukas_autonom` if that repository is connected.

## Configuration

1. Keep `LUKAS_TELEFON_STRENG=true` for public inbound calls. The
   [example configuration](../.env.example) sets this value. A deployment
   that omits it uses the older, less restrictive behavior.
2. Before considering owner access, review the trust boundary. Provider
   signatures verify the webhook delivery. Caller ID can be spoofed, so it
   cannot prove who is speaking. The incoming number and its assignment to
   the configured contact affect authorization. A spoken name or a display
   name in the SIP headers cannot grant access.
3. For a read-only lookup, set `LUKAS_TELEFON_OWNER_CONTACT_LOOKUP` to the
   exact saved contact name. The startup check rejects ambiguous names and
   logs the contact ID, access level and configuration status. Clear the
   lookup after verification.
4. Only if you accept the caller-ID risk, review the stored number and set
   `LUKAS_TELEFON_OWNER_CONTACT_ID` to the confirmed contact ID. Its level
   must be `privat` in the dashboard. Owner tools require strict mode to be
   disabled. Review this decision whenever the number or contact changes.

The [authorization check](../artifacts/api-server/src/lib/phone-owner.ts)
requires an unexpired, signed incoming call context, a matching number,
the selected ID and a private contact. The live session checks the ID and
access again. Public, blocked, unassigned and outbound calls receive no owner
tools. Normal tool policies, approvals, spending controls and background
pauses still apply.

## What callers hear

The session requests one immediate greeting in German. The full private
system context loads only when an authorized task reaches the backend.
Diagnostics distinguish the greeting request, provider acknowledgement and
first audio or text event. Acknowledgement alone cannot establish that the
caller heard the greeting. Startup diagnostics can also check whether the
GitHub integration can read a source file from the deployed branch.

Incoming calls can use the company knowledge marked public under **Settings →
Company knowledge**, together with the attribution notice. Keep private
information out of public entries. German number matching handles national,
`+49` and `0049` forms. Existing contacts retain their access level.

## Website analytics

The private dashboard and an authorized phone task both use
`lese_website_kennzahlen`. Questions about visits, page views, scroll depth
and time on site can select it directly. Other wording can use tool discovery.
The default window is the last seven days. Each day is a rolling 24-hour
interval ending at retrieval.

| Source | Available days | Retrieval |
| --- | --- | --- |
| `LUKAS_WEBSITES` | 1, 7, 30, 90 | Dashboard SQL summary |
| `LUKAS_WEBSITES_EXTERN` | 7, 30, 90, 180 | Fixed destination with a server-side read token |

Keep page views, sessions, form activity and saved bookings separate. Missing
or partial measurements must remain distinguishable from measured zeroes.

## Tasks, approvals and hang-up

An authorized request follows the dashboard's `runLukasTurn` path for memory,
prompt modules, routing, tool discovery and permissions. The first delegated
task creates a private dashboard conversation. Its ID ties messages, tool
receipts, approvals, code proposals, browser sessions and checkpoints together.

A request to call a new number needs explicit, one-time authorization for
that destination in the current owner transcript. Earlier messages and model
metadata cannot grant it.

Hanging up discards tasks still waiting to start. Work already underway can
continue under the usual work budget, beyond the former two-minute call limit.
Check the dashboard for the result. Say “stop” during the call or use the stop
control in that conversation to cancel further work. Check external effects
already in progress before trying again. After a server restart, review the
saved checkpoints and request continuation in the dashboard.

## Verification

The internal comparison covers 16 families of dashboard and owner-call tasks.
Separate checks exercise tool discovery, private and public sessions, topic
changes, parallel reads, approval identity, persistence, failed storage,
cancellation and hang-up. The
[website metrics checks](../artifacts/api-server/scripts/check-website-metrics.mjs)
cover retrieval windows, failed or incomplete data and booking counts.
PostgreSQL integration tests exercise real storage and roll back synthetic
analytics events. The tests use simulated models and phone providers.
End-to-end audio and provider delivery still require a separately approved call.

## Spoken approval in the private dashboard

This is separate from phone access. Only the authenticated private WebRTC session
can offer a spoken approval. Public widgets and SIP calls never receive that capability.
Use a private room or headphones. Anyone who can hear the code and reach the
active microphone could respond. There is no speaker identification.

For a single short call request, SMS, single-recipient email or callback in a
specified number of minutes, listen to the entire German readback. Verify the
destination and content. Say **Freigabe** followed by the four digits separately
within 90 seconds of challenge creation. A bare yes does not authorize anything.
A different reply ends the spoken attempt. Deny any unwanted pending card in
the dashboard. Check the action history before retrying an uncertain outcome.

The backend checks the Live output transcript against the review before
accepting the next delegated input transcript. This cannot prove audible playback.
Transcription differences, overlapping audio, multiple drafts, unsupported fields,
long messages and expired codes can require manual review. Use international
numbers. Callback contacts must already allow calls. Payments, arbitrary plugin
operations and critical permissions are outside the voice approval list.
The provider still processes live audio and transcripts.
