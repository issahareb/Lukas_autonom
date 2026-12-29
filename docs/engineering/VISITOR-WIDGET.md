# Website chat for visitors

[Personal installation](../../README.md#running-it) · [Settings](../../.env.example) · [Spending limits](BUDGET.md) · [Widget source](../../artifacts/api-server/public/widget.js)

Use this chat for public questions about an operator and their projects.
For employees working on a specific order or ticket, see the
[Enterprise case panel](EMPLOYEE-PANEL.md). The visitor widget has no
employee login or access to that panel.

## Try it without a model

Open `/embed-demo.html?lang=en` on your Lukas server. Switch to German with
**Deutsch** or `?lang=de`. Select a theme and accent, try the fictional
studio and copy the installation code. **Start over** resets the example.
The preview loads static files, answers in the browser and blocks network
connections inside the sample chat. Voice and follow-up settings only
change the generated code. No API key, audio or model request is needed.

## Install on your website

1. Set up [Lukas Personal](../../docs/operations/README.md#docker-compose)
   with HTTPS. Decide which facts and company documents are public. The
   [public prompt](../../artifacts/api-server/src/lib/public-prompt.ts)
   can include the operator profile, public facts, personality, current
   mood and customer-facing knowledge. Review them before sharing.
2. On the Lukas server, configure the OpenAI connection and
   `LUKAS_PUBLIC_MODEL`. Review `LUKAS_PUBLIC_FALLBACK_MODEL` and the
   provider's budget. Use a provider spending cap. Set
   `LUKAS_WIDGET_HOSTS=example.org,www.example.org` with your exact
   hostnames, separated by commas. Set `LUKAS_WIDGET_SUGGESTIONS=off` to
   suppress the optional extra model request server-wide. Restart Lukas
   or recreate its container after changing environment variables.
3. Put the script once before `</body>` on the visitor website. Replace
   `lukas.example.org` with your own Lukas server. Keep all credentials
   in server configuration. The example starts with text only.

```html
<script src="https://lukas.example.org/widget.js" defer
  data-lang="en" data-theme="light" data-accent="#225337"
  data-voice="off" data-suggestions="off"></script>
```

4. Open the public page in a private browser window. Opening the panel
   should show one greeting without starting a microphone or chat request.
   Sending a real message can incur a charge. To check interactions for
   free, use the local preview or the tests below.

## Public conversation and evidence

The language setting selects a reviewed English or German profile for
chat, live voice, optional follow-up questions and the sales contact
draft. Visitors can ask in a different language. Shared records stay in
their original language. A short public description of Lukas replaces
private operating instructions in website requests. Visitors can ask
about typical capabilities, but the chat cannot use the operator's tools.

## Knowledge that stays current

The visitor chat keeps two things up to date without manual entries.

**About Lukas.** The chat reads the capabilities and limits from the README and
[changelog](../../CHANGELOG.md) that ship with the running code. A deployment that adds a
feature also changes the answer.

**About you.** For every website in `LUKAS_WIDGET_HOSTS` and
`LUKAS_VERTRIEBS_CHAT_ORIGINS`, Lukas reads `https://your-site/llms.txt`. If these files
name exactly one GitHub profile, it also reads that profile's public repositories.
Forks, archived and private repositories stay out. Pages are read every 15 minutes, GitHub
once an hour, always without credentials.

`llms.txt` is a plain text file with your services, prices, projects and contact details.
Publish only what visitors may quote. A price from this file counts as a shared fact, and it
takes precedence over an older entry in Company knowledge. A page that answers with 404 is
dropped at once. An unreachable page keeps its last text for up to 24 hours.

Set `LUKAS_PUBLIC_SOURCES` to add up to four sources, separated by commas. Use an https
address of a `.txt` or `.md` file, a hostname or a GitHub profile. Set it to `off` to turn
loading off. **Company knowledge** in the dashboard lists each source with its last check and
can check them immediately. The [loader](../../artifacts/api-server/src/lib/public-sources.ts)
accepts plain text only and limits each source to 6,000 characters.

## How the chat handles prices and deadlines

Each request takes a fresh snapshot of shared facts. The website checks
numeric amounts against their units, including EUR, USD, GBP, CHF,
percentages and durations. For example, a price of USD 885 and delivery
within 14 days support neither EUR 885 nor a 14% discount. Business days
and calendar days are distinct. Sales examples, assistant turns and model
instructions cannot substantiate a quote.

The chat can repeat a visitor's budget as a request. It checks a proposed
price against the shared facts. In the text stream it substitutes a
clarification for a sentence that fails this check. It drops unsupported
follow-up suggestions and rejects ambiguous or unsupported contact drafts.
A draft can suggest a name, phone number or email address only when found
in visitor turns. These fields do not establish identity or permission to
contact someone. The visitor reviews and submits the form.

The [filter](../../artifacts/api-server/src/lib/fact-check.ts) recognizes
specific English and German wording. It can miss paraphrases or numbers
written out in words. A match does not establish that the service,
currency behind a bare dollar sign, scope, date or terms are correct.
Check a quote before making a commitment.

On incoming business calls with live transcripts, a separate observer
uses the shared telephone knowledge and earlier caller speech. It flags
suspect statements for review after speech. It cannot retract audio.
The website's text checks do not cover every voice provider.

## Configure the embed

| Script attribute | Behavior |
| --- | --- |
| `data-lang` | `en` or `de`. The widget tries the explicit setting, the page language and the browser language in order, then defaults to German. Regional variants such as `en-GB` work. |
| `data-owner` | Operator name for the default greeting and subtitle. |
| `data-title`, `data-subtitle`, `data-greeting`, `data-placeholder`, `data-button-icon` | Override the visible text or launcher icon. Supply these in the site's language. |
| `data-theme`, `data-accent`, `data-accent2`, `data-bg`, `data-text` | Light or dark (default) theme and optional CSS colors. Check contrast on both themes. |
| `data-width`, `data-height`, `data-radius`, `data-font` | CSS lengths including units and an optional font family. Narrow screens use the available viewport. |
| `data-position` | `bottom-left` or the default bottom right. |
| `data-api` | Optional trusted Lukas server origin if it differs from the script origin. |
| `data-suggestions` | `off` skips the optional model-generated follow-up. The initial local question buttons still work. Omitting it preserves the server default. |
| `data-voice` | `off`, `classic` or `agent`. Older embeds that omit it default to classic where speech recognition is available. |

## Privacy, billing and diagnostics

- A real chat sends recent messages to the server for each response. The
  endpoint takes the last 20 entries and limits each to 2,000 characters.
  Provide a privacy notice and check your processing terms with each
  provider. A public widget is unsuitable for sensitive information.
- **Classic** uses browser speech recognition, which may process speech
  outside the device. A recognized final utterance is submitted to chat.
  Tap again to cancel dictation. Spoken replies use ElevenLabs with
  `ELEVENLABS_API_KEY` and optional `ELEVENLABS_VOICE_ID` and
  `ELEVENLABS_MODEL_ID`. Current embeds send text in a POST body. Update
  cached copies of older scripts that used query parameters and review
  access-log retention.
- **Agent** connects microphone audio through WebRTC to OpenAI Live.
  Check access to `LUKAS_LIVE_MODEL` and `LUKAS_LIVE_VOICE` and require
  HTTPS. Public sessions have a three-minute limit and no tools. Closing
  stops local capture and requests session closure. Work already started
  upstream may still be billed.
- **403** usually indicates a missing or mismatched site hostname.
  `localhost` and `127.0.0.1` are also accepted for development. Browser
  origin checks and rate limits cannot authenticate a person or guarantee a
  spending cap. Restrict public access and costly routes at your gateway.
  Hiding the microphone does not disable server endpoints.
- **429** means the visitor should wait. The text route limits chat
  requests to 20 per five minutes per client address. If replies stop
  early, check the provider, proxy streaming and server logs. An interrupted
  framed reply stays out of the next conversation turn.
- If the launcher is missing, check the script URL and your site's
  content security policy. The widget needs permission to load the
  script, connect to the API and apply its embedded styles. Classic audio
  uses `blob:` media. Evaluate the policy before embedding third-party
  scripts. The widget runs in the host page.
- `LUKAS_VERTRIEBS_CHAT_ORIGINS` selects the separate sales text flow
  for exact HTTPS origins. List only sites that implement the contact-card
  event and visitor confirmation. The standard widget does not submit
  enquiries. A sales origin alone gives no voice access.

## Voice sessions and interrupted requests

The current widget uses WebRTC for live conversation and a separate
audio route for read-aloud. When someone leaves before dispatch, Lukas
checks again after the spending reservation. If a WebRTC session is
already being created, the server first needs its ID to request closure.
Check for the provider's closure event. A lost provider response, an
interrupted session or a budget reservation can still incur charges or
hold capacity. These checks do not refund a reservation.

Older ElevenLabs embeds can use `GET /api/public/voice-session` only with
a configured `ELEVENLABS_API_KEY` and `ELEVENLABS_AGENT_ID`. Dedicate that
agent to visitors. Leave its ID empty to turn off ticket creation.
A client may omit `agent_id` or confirm that exact ID. Another ID returns
404. Treat the signed WebSocket URL as a temporary credential and never
save it in logs. The endpoint checks its shape and provider domain. The
provider verifies the ticket.

The optional ElevenLabs custom language endpoint uses a separate
server-to-server credential, `ELEVENLABS_LLM_TOKEN`. A regular reply
requires nonempty text and a provider stop. A streaming client must
observe both a successful stop and `[DONE]` before accepting the whole
answer. A failure before streaming returns an HTTP error. After streaming
starts, an error frame or a lost connection means the reply is incomplete.
Audio or fragments already delivered cannot be recalled.

## Check the integration offline

With the [development dependencies](OFFLINE-REVIEW.md) and Chromium
installed, run from the repository root. Tests use synthetic responses,
fake speech devices and a loopback preview server.

```sh
node --test artifacts/api-server/scripts/check-widget-browser.mjs
cd artifacts/api-server
node scripts/check-live-public.mjs
node scripts/check-live-session.mjs
node scripts/check-sales.mjs
node scripts/check-fact-check.mjs
```
