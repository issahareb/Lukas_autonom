# Browser without VPS

`browse_page` and `browser_do` Used for the use of the `LUKAS_BROWSER_URL` The separate service under `services/browser`Failure does not result in SSH or an automatic repetition of form actions; without the new configuration, the previous VPS adapter will remain for other installations.

Railway: own service, root `/services/browser`, Dockerfile `Dockerfile`, Port 8080, Healthcheck `/healthz`, Volume `/data`On both services, the same random `LUKAS_BROWSER_TOKEN` set (at least 32 characters).Only the main API gets `LUKAS_BROWSER_URL=http://<privater Host>:8080`Do not provide public browser domain and SSH, database or model keys to the browser service. `LUKAS_BROWSER_STARTUP_CHECK=true` checks from the main API once per start the complete render connection against example.com.

Each session name selects a separate profile. Pages and forms remain open between tool calls. The service can close an idle profile after ten minutes or when it needs capacity. The volume retains cookies, local storage and the last URL. Unsubmitted form data is lost on restart. The worker allows two concurrent jobs, three open profiles and 150 seconds per job. It never retries an uncertain outcome automatically.

The Chromium process does not receive any service keys in its environment, and its HTTP(S) traffic runs through a proxy that only allows public IPs on port 80/443 and keeps the tested IP when the connection is established. This also applies to sub-resources and forwardings. Internal addresses, files, metadata endpoints and URL access data are rejected. Uploads are limited to existing files under `/data/uploads`; VPS paths are not available there. Secrets are first used in the browser service, edited in the text and screenshots for sessions with stored secrets are suppressed.

`web_search` asks, in this order: Brave Search if `BRAVE_SEARCH_API_KEY` is set ([Brave Search API](https://brave.com/search/api/), billed by Brave); the web search of OpenAI, then the one of Claude, if a key of that provider is connected (each 0.01 USD per search plus tokens, prices of [OpenAI](https://developers.openai.com/api/docs/pricing) and [Anthropic](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool), up to three searches per question, booked in the usage and the monthly budget; `LUKAS_PROVIDER_SEARCH=off` switches it off); then the public pages of DuckDuckGo, and in the browser Bing, Google and DuckDuckGo. In the browser the first provider whose hits fit wins; if none does, Lukas gets the best ones together with a note that they do not fit. Captchas and sign-in walls are never bypassed, and search engines often show them to browsers in a data centre, so the public pages alone are not dependable. A search that finds nothing is reported as an error.

Exams: `npm test --prefix services/browser` launches real Chromium against controlled HTML fixtures (JS, multi-appearance forms, session isolation, persistence, secret handling). `check-browser-service.mjs` checks API routing, provider error searches, and the exclusion of SSH fallbacks.

## Watching and taking over

While Lukas works in the browser, the chat shows the page live. "Take the wheel" opens it at full size: clicks, scrolling and keys go straight to the page, a phone gets the phone layout, sign-in windows are followed automatically. Lukas asks for this himself with `browser_uebergabe` when a sign-in without a stored credential, a code, a captcha, a payment confirmation or personal details are needed. He never solves a captcha.

- Only the dashboard can watch or operate (`/api/lukas/browser/sicht`, `/uebernahme`, `/eingabe`, behind the same sign-in as the rest). Lukas has no tool that leads there.
- As long as someone is at the wheel, Lukas' own steps in that session do not run; a plan already running stops before its next step. The hold ends with "Done", or five minutes after the last input.
- Pictures and keystrokes are neither stored nor logged and never reach the model. What was typed into password, code or card fields is removed from every later page text, and the session sends Lukas no more screenshots. Text typed into ordinary fields stays visible to him as part of the page.
- "From the wallet" fills the tapped field with a [wallet](wallet.md) entry after the wallet code. Passwords are only offered, and only accepted, on their own website and in a password field.
- The browser service needs the version with `/watch`, `/takeover` and `/control`. With an older one, or the VPS adapter, the chat simply shows no live view.

## Recording motion videos

The same service reads company pages (`/study`) and records the frames of a [motion video](motion-videos.md) (`/film`). A film document runs in its own browser without a profile, cookies or network. `/healthz` reports `film: 1`. If it is missing, deploy the service again in the version of Lukas. The image contains the free fonts Inter, Manrope, Sora, League Spartan, Bebas Neue, EB Garamond and JetBrains Mono from Debian.
