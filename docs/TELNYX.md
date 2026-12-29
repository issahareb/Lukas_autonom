# Telnyx telephony

`LUKAS_TELEFON_ANBIETER=telnyx` activates Telnyx. Without this switch, Twilio remains active.

Server variables: `TELNYX_API_KEY`, `TELNYX_NUMMER` (E.164), `TELNYX_APP_ID`, `TELNYX_PUBLIC_KEY`, existing OpenAI key, `OPENAI_PROJECT_ID`, `OPENAI_WEBHOOK_SECRET`. `LUKAS_LIVE_MODEL=gpt-live-1` and `LUKAS_LIVE_VOICE=cedar` common for phone, dashboard and voice widget. `LUKAS_TELEFON_MODELL`-/`LUKAS_REALTIME_*`Values are not used in the live path.

The TeXML application requires an active outbound voice profile and associated voice number. Your voice URL is `https://<LUKAS-DOMAIN>/api/telefon/telnyx/texml`, method POST. The OpenAI project must deliver `live.transport.incoming` to `https://<LUKAS-DOMAIN>/api/telefon/eingehend`. No recording is activated.

Incoming TeXML requests are checked via Ed25519 and the timestamp, and the exact form-encoded body remains intact, only the configured connection and phone number are accepted, and the response connects to the OpenAI SIP destination via TLS. The signed `X-Lukas-Context` correlates direction, participant and event; OpenAI must deliver this SIP header in the signed incoming webhook; a missing or manipulated context is rejected in Telnyx mode. SIP Caller ID alone still proves no identity: `LUKAS_TELEFON_STRENG` retains its existing effect.

Starting from the point, LUKAS first checks the contact sharing or a one-time order from the private dashboard chat including lock status and then the actual activation status of the telnyx number. `POST /v2/texml/calls/{connection_id}` gets `From`, `To` and inline `Texml`. The participant context is HMAC-signed and valid for three minutes; it survives a server restart. OpenAI webhook duplicates of the same `live_…` session ID share the same work while being accepted and are ignored for ten minutes after success in the process. The webhook response is only confirmed after successful processing. real-time events are ignored so that the wrong protocol is not accidentally chosen. Deduplication is per process; if there are multiple replicas, it must move to a shared memory.

The protected `GET /api/lukas/telefon/telnyx` and the phone page distinguish technical setup and phone number sharing. A startup check logs the provider status without keys or signed TeXML content. `requirement-info-pending` is not an active number; documents must be submitted and confirmed to Telnyx.

Examination: `node scripts/check-telnyx.mjs` in the API server tests signatures via form data, abgelaufene/manipulierte data, incorrect connections, signed call allocation, webhook duplicates, blocked numbers and the real API contract with mocked provider. A final live call test for both directions is only possible after phone number release.

## GPT Live Connection

In the OpenAI project, the existing webhook must subscribe to the `live.transport.incoming` event under the same URL. `realtime.call.incoming` alone is not enough. The signature key remains `OPENAI_WEBHOOK_SECRET`. No recording is activated.

The server accepts `POST /v1/live/sessions/{session_id}/accept` and connects an authenticated sideband WebSocket. Keys and private backend statements remain server-side. `cedar` is the default voice, `marin` can be selected via `LUKAS_LIVE_VOICE`.

GPT Live takes over the conversation flow. Knowledge questions are answered on the server side via Lukas' existing model router. Telephone calls are expressly not provided with tools; the previous caller ID weighing still does not authorize actions. The authenticated dashboard voice channel, on the other hand, can use Lukas tools via its existing approval check.

Before the first productive conversation, check the release of GPT Live in the OpenAI project, the live webhook and an active telnyx number. Automated tests use local provider dummies and do not trigger real calls.

## Telephony test with paused autonomy

`LUKAS_BACKGROUND_PAUSED=true` stop self-launched railway runs: autonomy, moltbook, self-healing, memory consolidation and automatic reflection. telephony and explicitly requested chat responses remain available. The setting applies over restarts; a deployment also terminates previous processes. `LUKAS_AUTONOMY_ENABLED=false` and `LUKAS_HEILUNG_ENABLED=false` resetting.

With `LUKAS_TELEFON_DIAGNOSE=true`, the server only checks metadata at startup: OpenAI model access, available events, Webhook subscription, and Telnyx number, TeXML voice URL, and outbound profile, which does not generate a language session. A positive result confirms neither credit nor the audio connection.

The separate Python agents on the VPS require a separate break. The inventory helper enabled by `LUKAS_PAUSE_VPS_BACKGROUND=true` initially checks only the existing processes and start mechanisms via the existing SSH access; `mode=inventory, paused=false` is expressly not a stop confirmation. Trading and databases are not part of this exam.

`LUKAS_TELEFON_WEBHOOK_REPAIR=true` is a deliberately activated setup step: it only adds `live.transport.incoming` to an existing webhook with the expected URL and receives its other events. After that, he checks the stored status and sends a harmless test event for signature verification. No calls occur. After successful setup, set the switch to `false` again.

## GPT Live requires encrypted SIP audio

The common TeXML for incoming and outgoing calls uses `;transport=tls;secure=srtp` in the OpenAI SIP target. TLS protects signaling, SRTP the audio track. TLS alone leads to HTTP 400 when live acceptance: `Live SIP calls require SRTP.` The signed `X-Lukas-Context` is preserved according to the URI parameters.

The Telnyx note “This is an automated call generated on the Telnyx platform ...” is independent of this: it also applies to paid accounts. This is due to account verification on Verified or Level 2; a deposit alone does not remove the reference.

Sources: [Telnyx SIP URI encryption](https://github.com/team-telnyx/telnyx-node/blob/b697a5ac3b86173a2ca2c837dd51ab7ce7c4db25/src/resources/calls/calls.ts), [Paid access restrictions](https://developers.telnyx.com/docs/account-setup/levels-and-capabilities/paid).

## Current call status

The telephone overview counts accepted and connected calls as ongoing only for a currently managed SIP session. Normal hang-up, time limit and confirmed server-side termination save the end status for incoming and outgoing calls. Old entries without a current session appear as "Current status unconfirmed"; this does not claim a proven termination. The original database messages are retained, so that later provider callbacks can still be processed, and this matching uses an API instance like live session management.

## Calling a new number directly in private chat

A new number that has not yet been saved can be dialed once with an explicit call request in the same dashboard message, for example: “Call +4915112345678 for the garden display and negotiate friendly about the price.” Merely mentioning the number does not give a request, the server binds the one-time approval to that number, and a tool parameter cannot generate it, and it is consumed before the provider call, so that repeated tool calls do not dial multiple times.

This does not create contact and does not give permanent call permission, unknown parties receive the public Lukas without tools, and existing contact blocks and deactivated call permissions remain effective. Other channels and autonomous runs do not receive this one-time approval, but there is no need for urgent discussions between the sellers, negotiations and short tests, and the background break remains active independently.

External phone calls use their own public prompt without an owner biography, portfolio facts or reminder queries. Lukas directs his idea according to the interview assignment and does not mention his AI nature without asking; on direct request he answers truthfully. Names and origin details (such as “I come from Kamil”) that are expressly commissioned for disclosure are approved for the respective conversation. Other private names and internal price caps remain private. The chat will pass on the conversation goal, presentation, shared origin information and offer as an occasion. A price cancellation does not automatically end every negotiation; an express desire for no further negotiations or contacts will be respected.

## Listening and pointing out during the conversation

The dashboard fetches a one-time 30-second ticket with Bearer authentication and receives both G.711 audio tracks via `/api/telefon/live-player` as WebSocket. The previous SSE endpoint remains compatible. Consent is still checked when connecting and every second. Stopping only ends the listening.

Text messages and “Talk in” are available when the call is ongoing. The microphone recording (maximum 20 Sekunden/4 MiB) is transcribed and then transmitted as a confidential client message via the server-side live control connection. No direct microphone transmission to the interlocutor. Listening is muted during recording; on iOS the player tries to reconnect after an interruption. A new tap may be required. Notices during the ringing are noted in this server instance until the connection is established for a maximum of two minutes.

`telefon_hinweis` complements a previously started call in private chat; `telefon_status` provides the numerical `anruf_id`. Text chats remain tied to their respective call. The private dashboard voice session can also address a specifically selected current call.

If the message is passed, the SIP control system waits five seconds after the last voice transcript. GPT Live does not provide authoritative turn-end events: transcript delays affect the timing. Unique mailbox announcements are recognized using multi-part phrases in the first 60 seconds and the conversation is terminated; mere mentions of a mailbox are not enough; unusual announcements can go unrecognized. Termination uses the existing SIP closure with Retry.

Without a different interview assignment, the idea is “Hi, here is Lukas, an assistant”. The addition “AI” is omitted from the idea; direct questions about AI nature are answered truthfully.

When calling incoming numbers, whether foreign or suppressed, the company greeting is “Hi, this is Lukas, the AI assistant of <Firma aus dem Profil> . How can I help you?”. A pronunciation aid for the company name belongs in the company knowledge (telephone area).

## Monitoring diagnostics and controls

The [stream format](https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming#frame-numbering) carries unsigned 32-bit RTP timestamps. For PCMU and PCMA the clock advances by 8,000 ticks per second. Each source can have a different starting value. The monitor converts signed modular differences into milliseconds per track and aligns initial packets on a monotonic server clock. This estimates the relative offset from arrival times. No common sender wall clock is available. The SSE and WebSocket players receive milliseconds. Check accepted frame counts for both tracks, rejected reasons and browser forwarding separately. Do not log tickets, audio or raw numbers.

After a tap, hiding the page stops the listening socket and discards buffered audio. Returning to the visible page requests a fresh one-use ticket. Transient errors back off for 0.5, 1 and 2 seconds. A refusal, end event, manual stop, removal of consent or change of call stops recovery. If iOS prevents the audio context from resuming, tap again. The call stays independent of the listener. Closing the page loses the listening request.

Leave number-level inbound recording off for TeXML. [Telnyx recommends application-controlled recording](https://support.telnyx.com/en/articles/5377454-call-recording). Recording channel settings do not change the live stream. The Voice Mail switch configures the number's inbox. It does not detect an answering machine at a destination.

Native answering machine detection remains off. The [connection-scoped dial route](https://developers.telnyx.com/api-reference/texml-rest-commands/create-a-connection-scoped-texml-call) does not document MachineDetection. The [account-scoped dial route](https://developers.telnyx.com/api-reference/texml-rest-commands/initiate-an-outbound-call) does. Switching would require an explicit choice of paid detection mode, validation of callbacks and call identifiers, and latency testing before use. Do not switch endpoints or redial after an uncertain result.

Run the server monitor check from artifacts/api-server with `node scripts/check-call-monitor.mjs`. From the repository root, `node scripts/check-phone-mutations.mjs` runs targeted mutations in disposable copies. With Playwright Chromium installed, `node scripts/check-phone-browser.mjs` verifies local Web Audio scheduling and socket recovery. CHROMIUM_PATH can specify an installed Chromium binary. No external calls are required.

## Private reception for Apple Business location verification

This is a receive-only, one-call alternative to the normal inbound assistant. It is disabled by default. It does not request an Apple call, interpret digits, send messages or submit codes. Optional replay temporarily retains the original announcement, including any spoken digits. The owner listens to the original audio and enters the business confirmation code directly in Apple Business. Do not use this for account sign-in.

Before any approved activation, check that only the owner holds the private API token. Use a single API instance, HTTPS, a valid Telnyx TeXML configuration and a proxy that supports WebSocket upgrades and unbuffered POST responses. Disable number-level recording, forwarding and any other independent audio capture. Redact query parameters and keep response bodies out of logs. Telnyx and network operators may retain call metadata and apply charges. The feature cannot check the portal recording toggle.

Only after approval, enable the capability with `LUKAS_BUSINESS_CALL=true`. No listener opens on page load. In the private phone page, explicitly arm the receiver immediately before requesting the Apple call. Choose **Save announcement** for a temporary replay. Use **Listen once for 90 seconds** for live audio without a recording. Those are separate actions. In live mode keep the page in the foreground with audio enabled. Switching apps can suspend audio on an iPhone.

The **next** matching signed inbound webhook within 90 seconds consumes the slot. The signature authenticates Telnyx, not the caller. Choose a quiet time and do not request the call until the dashboard indicates readiness. A competing call can consume the slot. A late or subsequent call follows the usual assistant path, which may store content. Do not rely on this feature when other calls are expected. If a call is missed, check the normal call status before retrying.

The provider receives a single-use WSS URL bound to the call ID. The server verifies the Telnyx Ed25519 signature over the exact stream URL before consuming the ticket. The stream must start in 10 seconds. Only the inbound mono G.711 track is accepted. The owner receives private, non-cacheable NDJSON. The connection ends on stop, cancellation, connection loss, invalid media or the 60-second limit. Neither mode starts an AI session, transcribes audio, recognizes digits or reconnects the provider. The live path never records the caller. A hash of the claimed call ID stays in process memory for ten minutes to handle retries. A restart loses this transient state. A prompt requiring a keypress cannot be handled by this receive-only mode.

### Temporary private replay

Only use **Save announcement** if authorized to record the next caller. Wait for the ready confirmation before switching apps. The server holds the next inbound call for a maximum of 60 seconds even if the browser disconnects. Return to the same tab, wait for the end of the call and tap Play. Stop and delete cancels the pending reception or removes its recording. The owner can replay audio until five minutes after the server finishes receiving it. A stream interruption may leave only partial audio. An empty stream is different from digitally silent audio. Neither a connection nor a signal proves that speech is audible.

The replay endpoint requires the owner bearer token and a fresh random 256-bit replay key sent in a header. Only this extra key is in tab session storage. Never log the headers, key, audio or response body. The browser uses a non-cacheable response and revokes its temporary playback URL when the tab is hidden or the deadline passes. The recording is in the single API process's memory and is lost on restart. The server clears the buffers at expiry and checks the deadline on access. Replaying does not extend the deadline. Closing the tab can lose access before expiry. This does not control any separate copies made by the carrier or the user's device.

Local checks from `artifacts/api-server` use `node scripts/check-telnyx.mjs` for signed webhooks and `node scripts/check-call-monitor.mjs --browser` for a loopback WebSocket, a real private POST and synthetic audio in Chromium. Set `CHROMIUM_PATH` when needed. These checks do not prove live carrier interoperability or mobile Safari playback.
