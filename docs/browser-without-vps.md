# Browser without VPS

`browse_page` and `browser_do` Used for the use of the `LUKAS_BROWSER_URL` The separate service under `services/browser`Failure does not result in SSH or an automatic repetition of form actions; without the new configuration, the previous VPS adapter will remain for other installations.

Railway: own service, root `/services/browser`, Dockerfile `Dockerfile`, Port 8080, Healthcheck `/healthz`, Volume `/data`On both services, the same random `LUKAS_BROWSER_TOKEN` set (at least 32 characters).Only the main API gets `LUKAS_BROWSER_URL=http://<privater Host>:8080`Do not provide public browser domain and SSH, database or model keys to the browser service. `LUKAS_BROWSER_STARTUP_CHECK=true` checks from the main API once per start the complete render connection against example.com.

Each session name selects a separate profile. Pages and forms remain open between tool calls. The service can close an idle profile after ten minutes or when it needs capacity. The volume retains cookies, local storage and the last URL. Unsubmitted form data is lost on restart. The worker allows two concurrent jobs, three open profiles and 150 seconds per job. It never retries an uncertain outcome automatically.

The Chromium process does not receive any service keys in its environment, and its HTTP(S) traffic runs through a proxy that only allows public IPs on port 80/443 and keeps the tested IP when the connection is established. This also applies to sub-resources and forwardings. Internal addresses, files, metadata endpoints and URL access data are rejected. Uploads are limited to existing files under `/data/uploads`; VPS paths are not available there. Secrets are first used in the browser service, edited in the text and screenshots for sessions with stored secrets are suppressed.

`web_search` is also available without a search keyword. If the direct DuckDuckGo search fails or does not deliver readable hits, Bing, Google and DuckDockGo are tried in the browser until verifiable hits are present. CAPTCHA/Anmeldeschranken is not bypassed; missing verified results are reported as errors; this does not repair a foreign MCP server.

Exams: `npm test --prefix services/browser` launches real Chromium against controlled HTML fixtures (JS, multi-appearance forms, session isolation, persistence, secret handling). `check-browser-service.mjs` checks API routing, provider error searches, and the exclusion of SSH fallbacks.
