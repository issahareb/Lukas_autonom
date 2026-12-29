# Website activity

First-party analytics for your own websites. The dashboard shows them under System → Websites: visits, clicks, sections, scrolling, forms, exits, and what stands out in plain words. Lukas reads the same numbers with `lese_website_kennzahlen` (totals) and `website_diagnose` (details for a diagnosis).

## Three ways to connect a website

| Way | For | Where |
| --- | --- | --- |
| One line of code | Any website, without a server of its own | System → Websites → Connect a website |
| Write token | Websites with a server that forwards events | `LUKAS_WEBSITES` (`domain:TOKEN_VARIABLE`, comma separated) |
| Existing analytics | Websites that already count for themselves, read-only | `LUKAS_WEBSITES_EXTERN` |

### One line of code

The dashboard creates a key and shows the line for the website:

```html
<script src="https://YOUR-LUKAS/lukas-visits.js" data-site="KEY" async></script>
```

- **Consent.** Nothing is stored or sent before a visitor agrees. By default the script shows a small question with two equal buttons, in German or English depending on the `lang` of the page. With `data-consent="own"` the banner of the website asks, and calls `lukasVisits.start()` or `lukasVisits.stop()`. An element with `data-lukas-visits` opens the question again. Do Not Track and Global Privacy Control always win. Whether your wording and legal basis are sufficient is for you to check.
- **Forms.** The script counts started, attempted and invalid forms. Only your website knows whether an inquiry really arrived: call `lukasVisits.formResult(form, true)` after a confirmed submission, or `false` after a refused one. Without this call every started form counts as not sent.
- **Leaving something out.** Elements inside `data-track-ignore` are never counted. `data-track-section` and `data-track-id` give sections and buttons a readable name.
- **Content Security Policy.** If the website has one, add the address of Lukas to `script-src` and `connect-src`.
- **The key is public.** Everyone can read it in the page. It only counts together with the address the browser reports, but a program can invent that address. Treat these numbers as an indication; for numbers that nobody outside can add to, use a write token. Limits: 120 batches a minute per visitor address, 50,000 events a day per website, 20 websites.
- **Removing** a website in the dashboard deletes its key and all its numbers. The script then stops at its next refused request.

### Write token

Set the token variable named in `LUKAS_WEBSITES` for each site on this API, and the matching `ACTIVITY_WRITE_TOKEN` on each website. Never expose either token through NEXT_PUBLIC variables. Each write token is restricted to its website. Website proxies allow same-origin HTTPS only, cap requests at 48 KB and rate-limit in memory.

All reads and SSE require the existing LUKAS bearer authentication. External analytics refresh every 15 seconds.

## Measurement definitions

- Explicit analytics consent; no visit storage or events beforehand. Withdrawal stops listeners and clears queued events and sessionStorage. DNT/GPC disable telemetry.
- Random per-tab session ID, expires after 30 minutes of inactivity. No cross-domain identity or association with inquiry contents.
- Active time: visible, focused tab with interaction in last 30 seconds, sampled every second; delta capped at 2 seconds. Cumulative page totals prevent repeated heartbeats from double-counting time.
- Engagement batches roughly every 5 seconds. Authenticated SSE invalidates dashboard after committed writes; 15-second fallback polling and reconnect. SSE is process-local; polling handles future multi-replica deployments.
- Scroll depth measures visible bottom edge, in 5% steps; scroll stop after 900ms without scrolling, including section and pixel scrollY. Stops are not exits. Exit is inferred from last observed position after 30 minutes without any new event.
- Clicks: source-position ID, repeated-element ordinal, section, sanitized destination without query or fragment, normalized viewport X/document Y. mailto/tel destinations retain only their protocol.
- Forms: start, changed field identifier, native validation failure, attempt, server-confirmed success/error. Never field values. Started and unsuccessful forms become abandoned only after 30 minutes; late success removes abandonment.
- Video play/pause/end with playback time. No session replay, mouse recording, typed contents, chats or full referrer URLs.
- Events use UUID idempotency keys; backend schema strips unknown data keys. 90-day retention is enforced at most hourly on ingestion. A comparison with the period before appears only when that period was recorded completely. Traffic without consent, blockers and browser shutdown loss mean totals are not all visitors or all inquiries.

## What stands out

The dashboard counts these findings itself, without a model, and only from 20 visits in the chosen period: forms where at least half of five or more started inquiries were not sent, forms with many errors, pages that most visitors leave in the first third, visits compared with the period before, the share of phones, and the strongest source. See [website-findings.ts](../artifacts/lukas-ui/src/lib/website-findings.ts).

Paths, element names and sources come from visitors. A conversation in which Lukas read a diagnosis therefore counts as one with external content, and later actions need stricter approval.

## Checks

- `artifacts/api-server/scripts/check-connected-websites-sql.mjs`: connecting, keys, origins, limits, comparison and removal against PostgreSQL.
- `artifacts/api-server/scripts/check-visits-browser.mjs`: the script in Chromium: consent, private contents, page changes, privacy signals.
- `artifacts/api-server/scripts/check-website-metrics.mjs`: the totals Lukas reads.
