# L.U.K.A.S.

*English · [Deutsch](README.de.md)*

A self-hosted, goal-driven AI agent. It has persistent memory, around 40 tools,
a team of subagents, a control dashboard, phone and sales channels — and a
checkpoint made of code that decides which of those may run without asking.

This README describes what **exists** (as of December 2026). What is missing is
listed under [Current limits](#current-limits), with the same care.

**WildClawBench with GLM-5.** L.U.K.A.S. averaged **46.508% across 60 tasks**
in our second run, up from 33.045%. Provider charges were **USD 9.50** including
graders and interrupted attempts. This self-reported result uses a replacement
audio judge on one task and five technical restarts. Simulating the reported
[audio grading failure](https://github.com/InternLM/WildClawBench/issues/65)
would give 45.922% overall. [Independent review requested](https://github.com/InternLM/WildClawBench/issues/68).
[Report and methodology](docs/benchmarks/wildclaw-glm5-2026-12-20/README.md) · [All 60 scores](docs/benchmarks/wildclaw-glm5-2026-12-20/results.csv)

**Claw-SWE-Bench.** In a [fixed `xhigh` run on 350 tasks](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md),
Lukas solved **270/350 (77.1%)** in the original grader reports and
**277/350 (79.1%)** after re-evaluating unchanged patches under repaired
test conditions. The report separates five additional cases and includes
the per-task results. OpenRouter charges were **\$16.07**.

In an earlier self-reported run with adaptive reasoning, Lukas
solved **278/350 (79.4%)** on the first pass and **289/350 (82.6%)** after
retrying 16 tasks interrupted by exhausted OpenRouter credit. The per-task
patches, transcripts and `report.json` files were lost with the rented server.
Only aggregate results survive. The published comparisons average three fixed
`xhigh` runs, so these numbers establish no rank.
[Results and costs](#how-it-is-tested) · [Run the adapter](artifacts/api-server/bench/swe/claw/README.md) · [Independent evaluation request](https://github.com/TokenRhythm/claw-swe-bench/issues/5)

**Why I’m asking for independent validation.** I’m an independent developer
with limited resources. My iPhone 13 Pro Max is the only device I use to
develop and maintain L.U.K.A.S. I have no laptop, desktop computer or server
of my own. I use cloud environments and rented virtual servers for builds,
tests and benchmarks.

This makes it harder for me to monitor long runs, recover from interruptions
and keep a complete record of each attempt. I’d be grateful if an independent
team could run the adapter under the standard Claw-SWE-Bench protocol and
publish the per-task results so others can check them.

**Grok 4.7 · Run 1.** With two known records, L.U.K.A.S. saved **28.0% per
correct decision** against Grok using tools. Each passed **196/200** trials
(100 synthetic cases tested twice). Calls fell from 600 to 200. With the
same data prepared for Grok, the saving was 2.7% and could reflect noise.
[Run 1 results and offline grading](docs/benchmarks/grok-4.7/README.md)

**Grok 4.7 · Run 2.** What if the next record depends on what Grok just read?
An experimental L.U.K.A.S. extension used the same model on 90 synthetic cases.
Each cell shows passes and API cost in USD per correct decision, including misses.

| Who fetches the records? | Choices or updates | All cases |
|---|---:|---:|
| Grok chooses each read | 56/60 · 0.011094 | 82/90 · 0.010412 |
| Simple prefetch | 54/60 · 0.007914 | 81/90 · 0.007843 |
| L.U.K.A.S. | 56/60 · 0.007566 | 80/90 · 0.007650 |

On the 60 choice or update cases, L.U.K.A.S. saved **31.8%** versus Grok
choosing each read. The primary comparison with simple prefetch showed a
smaller, uncertain **4.4%** saving. Across all 90 cases L.U.K.A.S. passed
two fewer than Grok. We report one completed run after an interrupted attempt.
[Run 2 method, restart and limitations](docs/benchmarks/grok-4.7-dynamic/README.md) ·
[Decision table](docs/benchmarks/grok-4.7-dynamic/decisions.csv) ·
[Check the arithmetic offline](docs/benchmarks/grok-4.7-dynamic/verify.py)

Created by **Issa Hareb** ([issahareb.me](https://issahareb.me)). Every installation starts fresh: no memories, no company, no phone number of anyone else. A setup wizard asks the new operator who they are on first start.

> **Languages**
> Choose English, German or automatic language selection on the dashboard
> and in Enterprise. The installer uses your locale or `LUKAS_INSTALL_LANG`.
> Some engineering notes, source comments and model instructions are in German.
> [Contributing](CONTRIBUTING.md) · [Operator guide](docs/engineering/OFFLINE-REVIEW.md) · [Code glossary](docs/GLOSSARY.md)

## License

The original source code in this repository is licensed under the GNU Affero General Public License, version 3.0 only. See [LICENSE](LICENSE).

Third-party material remains under its own terms. The bundled Manrope font package is licensed under the [SIL Open Font License 1.1](artifacts/lukas-ui/public/fonts/OFL-Manrope.txt). Names, logos and media are not relicensed by the source code license. Under section 7(b) the author attribution must be preserved; see [NOTICE](NOTICE).

---

## What makes it different from a chatbot

**It keeps working when nobody is watching.** By default every 4.5 hours
(`LUKAS_AUTONOMY_INTERVAL_MIN`), `lib/autonomy.ts` checks whether there is
anything to do: active goals, new replies, events. If nothing changed since the
last run, no model is called at all. Optionally the database wakes it: triggers
on goals, approvals and replies report changes after commit, batched and
throttled ([intelligence-v2](docs/intelligence-v2.md)).

**It decides how.** There is no "research loop" and no "YouTube loop". There is
one loop that reads goals and asks Lukas: what am I working on now, and with
which tool?

**No fixed number of rounds.** If a task needs twenty commands, it runs twenty.
Going in circles is met with a hint, not a brake (`lib/arbeitsschleife.ts`); the
limits are a token and time budget per turn and a daily budget
(`lib/tagesbudget.ts`).

**"Done" only counts with evidence.** The final answer is checked against the
tool calls that actually happened (`lib/erfolgsbeleg.ts`): "the email is sent"
without a successful send gets corrected. With `LUKAS_SUPERVISION=true`, a
**different** model reviews the result of autonomous runs before it counts as
done (`lib/autonomy-review.ts`, `lib/supervision.ts`).

**Figures to customers need a source.** Website chat and phone talk to
strangers without per-message approval. Every sentence with a price, percentage
or deadline is checked before it goes out: each number must appear in the
approved company facts or in the visitor's own words, otherwise the sentence is
replaced by an honest "I can't confirm that here" (`lib/faktenpruefung.ts`). On
the phone the sentence is already spoken, so it is flagged for review instead.

**A daily report, built from rows, not from a model.** Every morning the
dashboard inbox gets a short report of the previous day: actions with external
effect and their outcome, approvals, how many customer conversations ran without
approval, what the fact check caught, and model usage (`lib/tagesbericht.ts`).
The idea came from a reader's comment.

**It can always be stopped.** A global emergency stop lives in the database,
survives restarts and deploys, and is one click on the dashboard home page. It
blocks every tool with an effect and all self-started work; reading stays
possible so the agent can explain what is going on.

**It sees what it does.** `browser_do` drives pages in a persistently logged-in
browser session and returns a screenshot — page text does not reveal whether a
cookie banner covers the button.

---

## What it can do

| Area | Concretely | Where |
|---|---|---|
| **Memory** | Memories, goals, diary, episodes and feelings in Postgres; hybrid retrieval — German full-text search with stemming (GIN index), embeddings and keyword proximity fused by rank (RRF); versioned memories (a replaced fact stays as history but is no longer current knowledge); compaction of long histories; a node/edge graph exportable as an Obsidian vault; consolidation worker | `lib/memory-*.ts`, `lib/gehirn.ts`, `lib/consolidation-worker.ts` |
| **Learning** | Every tool call records its outcome; after three failures the prompt states **why** it failed. Answers can be rated in chat (thumbs up/down), corrections flow back, and each rating is booked as an acceptance of the task it came from. With supervision: learned review checklists (2–5 steps), reused only after repeated confirmation. **Skills**: proven workflows as reusable instructions — only name and one line in the prompt, the full instruction on demand (`skill_lesen`); Lukas can only draft, the owner activates. **Learning new skills**: daily, workflows that succeeded at least three times with the same tools are distilled into a draft (when, inputs, prerequisites, steps, done-criteria, failure cases); `SKILL.md` files (open format used by Claude, Hermes, OpenClaw) can be imported by link or text, also by Lukas himself (`skill_importieren`). Secrets are stripped, suspicious instructions flagged. The **Skills** page (Knowledge) lets the owner trial a draft: after 2 successful runs it becomes active, after 2 failed runs it drops back; active skills with a weak success rate are flagged | `lib/lernen.ts`, `lib/reflection.ts`, `lib/supervision.ts`, `lib/skills.ts`, `lib/skill-lernen.ts` |
| **Feelings** | Derived from the situation instead of named; each feeling carries a consequence for the next action | `lib/bewertung.ts`, `lib/emotion-engine.ts` |
| **Web** | read (`browse_page`), **operate** (`browser_do`), search, fetch — through a dedicated browser service on Railway, no VPS needed | `lib/browser*.ts`, `services/browser` |
| **[Private development](docs/engineering/RAILWAY-DEVELOPMENT.md)** | Start a web prototype once. L.U.K.A.S. tests it on mobile and desktop, fixes problems and returns screenshots for review. Optional SQLite checks reopen saved records. Accept to download the tested source. Railway Sandboxes are opt-in and billed separately. | `lib/lukas-core/src/development`, `lib/development-view` |
| **Code** | Per-conversation sandbox and a shell on the droplet (both via SSH), reading and searching GitHub, change proposals the owner accepts in the dashboard | `lib/code-sandbox.ts`, `lib/github.ts`, `lib/proposals.ts` |
| **Communication** | Dashboard chat (SSE), WhatsApp, reading and sending email (with approval), SMS via ClickSend (in and out) | `routes/*`, `lib/sms.ts`, `lib/email.ts`, `lib/whatsapp.ts` |
| **Phone** | Inbound and outbound calls via Twilio or Telnyx with an OpenAI Realtime voice; call notes and phone enquiries in the dashboard; callback queue; an owner line with call briefs; diagnostics and webhook repair. Credentials and number come only from your own environment variables; without them the dashboard shows a guide and a **"Set up with Lukas"** button that has Lukas walk you through the connection step by step (`telefon_einrichtung`) | `lib/telefon*.ts`, `lib/ai/live-session.ts`, `lib/rueckrufe.ts` |
| **Sales** | Website chat and business calls sharing one sales playbook: needs analysis, objection handling, price firmness, real prices and proof, hard red lines. A contact card the visitor submits themselves. A quick-witted persona that turns off-topic questions back to business | `lib/vertrieb.ts`, `lib/telefon-geschaeft.ts`, `routes/public.ts` |
| **Team** | nine subagents with their own profiles — doer, researcher, idea checker, analyst, writer, code reviewer, developer, failure analyst, collector | `lib/subagents.ts` |
| **Models** | Routing by task profile (fast, general, reasoning, code, long context) across OpenAI, Anthropic, Google, OpenRouter or a local OpenAI-compatible model, chosen per task in the dashboard; prompt cache, per-call usage receipts, fallback models | `lib/lukas-core/src/modell/*` (shared core), [docs/modellrouting.md](docs/modellrouting.md) |
| **Cost** | Usage per task, channel and model including cache share; weekly report; daily budget with warning and optional stop. The tool set stays stable per conversation so the prompt cache also hits between two messages; separate cache keys per channel and per phone note. Read cache for idempotent reads (5 min, cleared by any action with effect); shortened tool results stay readable by reference (`lies_ergebnis`) instead of being fetched again; autonomous runs without a single successful work step are rejected deterministically, before any paid review; reasoning depth is raised only after two failed rounds in a row; the context window starts small for every task and grows in two steps (2×, 4×) only when the task shows it needs more — a shortened result read back, the window cut, two failed rounds, a long run — and the next task starts small again | `lib/verbrauch-*.ts`, `lib/tagesbudget.ts`, `lib/werkzeug-auswahl.ts` |
| **Goals & schedules** | Goals carry a checkable acceptance criterion (`erledigt_wenn`); *completed* is refused without evidence. **Goal balance**: every work run that touches a goal is linked to it, so each goal shows its measured effort (runs, model calls, tokens, model time, acceptances) next to the benefit Lukas states when closing it; the autonomous briefing shows the effort per goal and explicitly allows dropping a goal that costs a lot and yields nothing checkable (`lib/ziel-bilanz.ts`). Standing orders: daily, weekdays, weekly or every N minutes (≥ 15) in the order's time zone, DST-safe, run exactly once even with concurrent ticks. Checkpoints per tool step, so an interrupted run tells the next one what already happened | `lib/zeitplan*.ts`, `lib/lauf-wiederaufnahme.ts`, `routes/plaene.ts` |
| **Control** | Global emergency stop (persistent, one click). Action ledger for tools with external effect: reserved before, closed after; anything interrupted is marked *unclear* and is not retried until the owner resolves it. Urgent notifications additionally go out as one bundled email to a fixed address (at most every 30 min) | `lib/notstopp*.ts`, `lib/aktionsbuch.ts`, `lib/alarm.ts`, `routes/notstopp.ts` |
| **Websites** | Visitor and enquiry numbers of the owner's websites (`LUKAS_WEBSITES`) and external analytics (`LUKAS_WEBSITES_EXTERN`) as a tool and in the dashboard | `lib/websites.ts`, `lib/website-kennzahlen.ts`, `routes/website-analytics.ts` |
| **Setup** | Animated wizard on first start: name, self-employed or private, import memories from ChatGPT, Claude, Gemini and others (with a ready-made export prompt per AI), company knowledge from a web page, file or text. A **Company knowledge** menu to maintain and import later, also "teach in chat". **Settings**: profile, full export, importing a Lukas backup, resetting personal data | `routes/einrichtung.ts`, `lib/sicherung.ts`, `lib/firmenwissen-import.ts`, `pages/einrichtung.tsx` |
| **Shared core** | `@workspace/lukas-core` holds what both products build on: model client and router, prompt cache, context window, compaction, usage receipts. The personal assistant and the enterprise service (`services/enterprise`) import it; it imports neither. CI runs the enterprise regression on every change | `lib/lukas-core`, `services/enterprise` |
| **Extensions** | external MCP servers, OAuth 2.1 with PKCE, discovery, dynamic registration | `lib/mcp.ts` |
| **Self-healing** | recurring errors are detected, analysed and presented as a proposal | `lib/selbstheilung.ts` |

**Dashboard** (`artifacts/lukas-ui`): built like an app — transitions and morphs
between pages, a cockpit with metrics and history, a "waiting for you" inbox,
the emergency-stop switch, command palette (⌘K), a full-screen brain view,
phone enquiries, approvals, notifications, credentials, light and dark mode.

---

## Security in five sentences

1. **A language model is never an authorization server.** Lukas decides *what*
   it wants to do; whether it runs is decided by `lib/policy.ts` — after the
   model, before the tool that holds the real credentials.
2. **Four tiers.** R0 (read) and R1 (internal) run on their own; R2 (external
   effect) and R3 (money, destruction) need the owner's approval. A tool
   without a tier is R2 automatically — *fail closed*. An approval covers
   exactly the arguments it shows (argument hash).
3. **Untrusted content makes it careful.** If Lukas recently read web pages,
   mail, MCP output or subagent results in the same conversation, shell, calls,
   code proposals and new subagents need approval even if they would otherwise
   run alone.
4. **Strangers get no tools.** Not "an instruction not to use any", but an
   empty array in the model call. The website chat has exactly one tool without
   effect: the contact card.
5. **Stopping always works.** The emergency stop is checked before the policy,
   survives restarts, and also halts event-driven runs and scheduled callbacks.

The full picture — trust boundaries, attacks, what is deliberately left open and
the remaining risk — is in **[docs/SICHERHEITSMODELL.md](docs/SICHERHEITSMODELL.md)**
(German). Reporting a vulnerability: **[SECURITY.md](SECURITY.md)**. Architecture with diagrams: **[docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md)**. All documents: **[docs/README.md](docs/README.md)**.

---

## Layout

Monorepo with npm workspaces:

```
artifacts/api-server        Express 5, built as a single ESM bundle (esbuild)
artifacts/api-server/bench  benchmarks and evals (SWE, tool routing, memory, sales)
artifacts/lukas-ui          Dashboard — React 19, Vite, Tailwind v4, wouter, framer-motion
artifacts/landing-page      the public page
services/browser            dedicated browser service (Playwright) on Railway
services/enterprise         multi-user evaluation build (see below)
lib/lukas-core              shared core: model client, context window, compaction
lib/db                      Drizzle schema, versioned migrations, Postgres pool
lib/api-spec, lib/api-zod   OpenAPI spec and the shapes both sides share
scripts/                    setup helpers (telephony, code sandbox, case study)
docs/                       architecture, security model, benchmarks, decisions
```

**[Enterprise evaluation](services/enterprise/README.en.md)** uses the shared
core and runs as a separate Railway service with its own PostgreSQL database.
CI checks it against a disposable database on every change.

| | Status in `main` |
|---|---|
| Tenancy | one organisation per installation (one instance per customer) |
| Accounts | No fixed seat limit by default. Operators can set `ENTERPRISE_ACCOUNT_LIMIT` for [creation and reactivation](docs/engineering/OFFLINE-REVIEW.md#enterprise-account-capacity). Daily usage limits still apply. |
| Login | personal access keys (48-hour or 14-day trial keys) or Microsoft Entra ID sign-in (OIDC with PKCE); no SAML, no group sync |
| Roles | management: everything · admin: creates and edits employee accounts, only with agents the admin holds · employee: the agents granted to them |
| Integrations | data sources read-only (IMAP, ClickUp, Fathom, Markdown/Obsidian); in Enterprise, ClickUp tasks can be created after a person approves them; Slack and Teams as chat channels |
| Development | [Isolated prototypes](docs/engineering/RAILWAY-DEVELOPMENT.md) for the owner and explicitly enabled users. Synthetic data only. Each model attempt counts toward existing quotas. |
| Limits | 40 jobs per day per installation, 10 per person, 3 at a time |
| Backups | Operators can [create, verify and rehearse a restore](docs/engineering/INDEPENDENT-REVIEW.md#recovery) with the encrypted PostgreSQL backup tool. Operators manage storage, keys and scheduling. |

Use it as a guided demo: one instance per prospect, test documents only,
time-limited keys for management and employees. Details:
[services/enterprise/README.md](services/enterprise/README.md).

---

## Running it

**One line, any Linux server** (installs Docker if missing, generates all
secrets, starts Lukas with its own Postgres):

```bash
curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
# with your own domain + automatic HTTPS:
curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | LUKAS_DOMAIN=lukas.example.com bash
```

The installer uses English by default and German on German systems. Override
the language with `LUKAS_INSTALL_LANG=en` or `de` before `bash`. On Windows use
a [WSL 2 Linux shell with Docker integration](https://docs.docker.com/desktop/features/wsl/).
On macOS start Docker Desktop first.

It prints the dashboard URL and, on first install only, the login token. The
setup wizard then asks for an AI provider — keys are stored encrypted, models are
picked in the dashboard.

Updates are pinned and reversible: running the installer again resolves the
branch to one commit, pulls exactly that image (`:sha-<commit>`) and records its
digest; with `cosign` installed it also verifies the image signature. Before
updating it backs up the database and the data folder to `./sicherungen` (last 5
kept). `LUKAS_ZURUECK=1 bash install.sh` returns to the previous version and its
database state. Your own settings go into `lukas.env`, which updates never touch.

**Docker Compose** (same thing by hand): `docker compose up -d` in a checkout.
Only `DATABASE_URL` is required (compose sets it). If `LUKAS_API_TOKEN` or
`LUKAS_TRESOR_SCHLUESSEL` are missing and `LUKAS_DATEN_DIR` points to a
persistent volume (the image uses `/daten`), Lukas generates them on first start
and keeps them in `/daten/geheimnisse.json` — read the token with
`docker compose exec lukas cat /daten/geheimnisse.json`. Without a persistent
directory nothing is generated: a vault key in a throwaway container would take
every stored AI key with it on the next deploy.

Compose mounts the named volume `lukas-daten` at `/daten`. When using
`docker run`, attach your existing data volume explicitly with `-v lukas-daten:/daten`
(substitute its actual name). Keep the same volume across upgrades. The image
only selects `/daten` automatically when it is mounted. On a host without
persistent storage, configure both secrets through the platform.

**From source:**

```bash
npm ci
cp .env.example .env      # fill in — every variable is explained there
npm run db:deploy
npm run dev:api           # server
npm run dev:ui            # dashboard, in a second terminal
```

**Without a database server (PGlite):** to try Lukas on one machine, skip the
Postgres setup entirely. `npm run build && npm run start:lokal` starts PGlite —
real Postgres compiled to WebAssembly, inside the Node process — with its data in
`.lukas-daten/postgres` (or `LUKAS_DATENORDNER`), applies the same migrations and
starts the server against it. The code path is unchanged: PGlite is reached over
the Postgres wire protocol, and CI runs the full integration suite against it.
Limits, by design: one process (a lock file refuses a second one on the same
folder), and all connections share one session, so locks only hold within that
process. For several instances or many concurrent users, set `DATABASE_URL` to a
real Postgres (the installer above does that).

With no DATABASE_URL, the API listens on 127.0.0.1 (port 5000 unless PORT is set).
On first start it creates private credentials in `.lukas-daten/postgres.zugang/geheimnisse.json`
or `<LUKAS_DATENORDNER>.zugang/geheimnisse.json`. Set `LUKAS_DATEN_DIR` to override the
credential directory. Use a private single-user machine. Keep custom data paths outside
the checkout and back up the credentials and database together while stopped.
After building, `node scripts/check-start-lokal.mjs` verifies startup, locking, API access
and restart on a temporary database. It needs port 5000 free.

**Checks** (the same as in CI):

```bash
npm run typecheck         # tsc across all packages, the check-*.mjs scripts, bench checks and the frontend tests
npm run test -w @workspace/lukas-ui   # dashboard tests only
npm run bench:vertrieb -w @workspace/api-server        # offline sales eval (playbook covers all scenarios)
npm run bench:vertrieb:live -w @workspace/api-server   # real sales conversations + judge, needs a model key
npm run bench:swe:smoke -w @workspace/api-server       # SWE coding agent end to end, scripted model + real container
npm run bench:swe:eigene -w @workspace/api-server      # 7-task Python smoke test, model calls can cost money
```

**Deployment:** Railway builds from `main` (`railway.json`). `start:deploy`
runs `db:deploy` (versioned migrations from `lib/db/migrations`) before
starting. If that fails, the server does **not** start — a server on a schema it
does not know fails later and somewhere unclear.

**Minimum required:** `DATABASE_URL`, `PORT`, plus `LUKAS_API_TOKEN` and
`LUKAS_TRESOR_SCHLUESSEL` (set them, or let Lukas generate them via
`LUKAS_DATEN_DIR`). AI providers are connected in the dashboard; a provider key
in the environment (e.g. `OPENAI_API_KEY`) is optional. Without the token the private API stays **closed**
(503), unless `NODE_ENV=development` is set explicitly.

**Background switches:**

| Variable | Effect |
|---|---|
| `LUKAS_OWNER_NAME` | fallback operator name until a profile exists from the setup wizard (neither set: neutral "Betreiber") |
| `LUKAS_WEBSITES`, `LUKAS_WEBSITES_EXTERN` | websites with first-party analytics, and external read-only analytics (see `.env.example`) |
| `LUKAS_WIDGET_HOSTS`, `LUKAS_VERTRIEBS_CHAT_ORIGINS` | where the widget and the public sales chat may run |
| `LUKAS_ANFRAGEN_EMAIL` | fixed recipient for phone enquiries (else the profile's contact address) |
| `LUKAS_PROJEKTE` | projects Lukas recognises reliably (JSON) |
| `LUKAS_EINRICHTUNG_IMPORT` | optional: seed profile and company knowledge on first start |
| `LUKAS_AUTONOMY_ENABLED` | allow autonomous runs at all |
| `LUKAS_AUTONOMY_INTERVAL_MIN` | interval of the "anything to do?" check (default 270) |
| `LUKAS_BACKGROUND_PAUSED` | pauses all self-started work; chat and phone keep working |
| `LUKAS_SUPERVISION` | independent review of autonomous results by a different model |
| `LUKAS_REVIEW_MODELS` | allowed review models, comma list `provider:model` |
| `LUKAS_GOAL_EVENTS_ONLY` | allows exactly the event-driven goal run despite the pause (supervision only). If the review-model probe fails at startup, only self-started work stays off; chat and phone keep running |
| `LUKAS_TAGESBUDGET_WARNUNG` / `LUKAS_TAGESBUDGET_STOPP` | UTC daily token thresholds for unattended starts. Zero disables the stop. Explicit operator requests remain possible. |
| `LUKAS_LOCAL_BILLABLE` | Set to `true` to include the local route, for example when it fronts a paid proxy. |
| `LUKAS_STABILE_WERKZEUGE_MAX` | cap of the cache-stable tool set per conversation (default 24) |
| `LUKAS_ALARM_EMAIL` | fixed address for urgent-notification emails; unset = no alarm mails |
| `LUKAS_TAGESBERICHT_EMAIL`, `LUKAS_TAGESBERICHT_STUNDE`, `LUKAS_TAGESBERICHT` | daily report also by mail to this fixed address; hour in German time (default 7); `aus` turns it off |
| `LUKAS_DATENORDNER` | data folder for `npm run start:lokal` (PGlite, without `DATABASE_URL`); default `.lukas-daten/postgres` |
| `LUKAS_LESE_CACHE_TTL_MS` | lifetime of the read cache (default 300000, 0 = off) |
| `LUKAS_BROWSER_BILDER` / `LUKAS_BROWSER_BILDER_SPERRE` | `aus` sends no browser screenshots to the model; a comma list of domains blocks them only there |

The **emergency stop** is deliberately not a variable: `GET/POST
/api/lukas/notstopp` or the switch on the home page. It takes effect
immediately and holds across deploys until lifted.

---

## How it is tested

The [local review guide](docs/engineering/OFFLINE-REVIEW.md) distinguishes
test doubles, embedded database checks and evidence requiring an independent
environment. The dashboard and API figures were checked locally on 18 December
2026 for this working tree. Server coverage and memory figures are historical
internal measurements. A simulated year cannot establish real operating life.

**Six hours of access and restart checks.** On 19 December 2026 three
local tests ran in parallel on the [release from PR #105](https://github.com/issahareb/Lukas_autonom/pull/105).
They checked **65,754 HTTP responses** across 36 planned process restarts.
The total includes 22,823 expected denials and conflicts. The tests used
synthetic data. They leave production uptime and independent review open.
[Results and limitations](docs/engineering/six-hour-checks/README.md) ·
[1,081 observations](docs/engineering/six-hour-checks/observations.csv) ·
[Check the counts offline](docs/engineering/six-hour-checks/verify.py)

| What | Result | How |
|---|---|---|
| Server test coverage | 71.4 % lines, 79.0 % functions; 42 of 203 files still untested | `npm run abdeckung -w @workspace/api-server`: the whole check chain under V8 coverage, mapped back to `src/` via sourcemaps; untouched files count as 0 % |
| Dashboard test coverage | 59.22% lines (3,027 of 5,111), 259 tests in 39 files | `npm run test:abdeckung -w @workspace/lukas-ui` |
| Memory retrieval | recall@5 100 %, MRR 0.96, 0 superseded facts leaked, abstains on 4 of 4 questions it has no knowledge for | `bench/gedaechtnis-eval-sql.mjs` against real Postgres, without embeddings (lower bound); before the stemming fix: 72 %, MRR 0.64, 1 of 4 |
| Long-term memory (simulated year) | 2,958 notes over 365 days: 11 of 12 facts from 10–12 months ago found in the top 5, 6 of 6 versioned updates with 0 superseded versions leaked, newer version on top in 5 of 6 unmarked updates, 10 of 12 notes for questions that need three of them, search p95 under 50 ms. Misses are synonyms ("allergic" vs "no nuts"), which need embeddings | `bench/gedaechtnis-langzeit-sql.mjs` against real Postgres, deterministic, without embeddings (lower bound); before weighting rare words: 10 of 12 and 8 of 12 |
| API documentation | 141 operations, no detected route missing | `cd artifacts/api-server && node scripts/check-openapi.mjs` |

The memory set is small (23 memories, 18 questions plus 10 held-out ones written
after tuning). The held-out questions were also answered by the old retrieval, so
they show the fix did not overfit, not that it generalises further.

### Claw-SWE-Bench

[Claw-SWE-Bench](https://github.com/TokenRhythm/claw-swe-bench) uses the official
SWE-bench harness. The [19 December fixed-effort report](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md)
includes [350 individual results](docs/benchmarks/claw-swe-xhigh-2026-12-19/results.csv) and an offline check.
The table below gives **two snapshots of the earlier self-reported run** of
DeepSeek V4.1 Flash via OpenRouter on 16 December 2026. **Only summary figures
survive.** The server was deleted with the patches, transcripts and per-task
`report.json` files. Individual results cannot be verified.

| Lukas v3, adaptive reasoning | Solved | Rate | Formula cost |
|---|---:|---:|---:|
| First pass, interruptions included | 278/350 | 79.4% | Unknown |
| Same run after 16 retries, aggregate only | 289/350 | 82.6% | \$21.77 |

OpenRouter ran out of credit during 18 tasks (HTTP 402). Two were already
solved and retained. Retrying the other 16 added 11 solves. One empty patch
timed out and counts as unsolved, leaving 349 evaluated tasks. The final total
includes 43/50 Python and 246/300 multilingual tasks. For retried tasks the
published cost uses the second attempt only. OpenRouter usage for the retained
attempts was reported as **\$14.38**. Total key spend that day was **\$17.48**,
including discarded attempts, a separate run and short tests.

The [published comparison](https://claw-swe-bench.github.io/) used the same
model with fixed `xhigh` reasoning and averaged three full runs. In the earlier run, Lukas used
the model default and increased effort after failures. These protocols differ.
The first pass was below both Hermes and OpenClaw. The retry-adjusted figure
does not establish an advantage in accuracy or cost.

| Published reference, fixed `xhigh` | Mean solved over 3 runs | Formula cost per 350 | Per solve |
|---|---:|---:|---:|
| Hermes Agent | 81.7 % | \$36 | \$0.126 |
| OpenClaw | 79.8 % | \$50 | \$0.179 |
| nanobot | 79.6 % | \$78 | \$0.280 |
| DeepSeek Harness | 76.5 % | \$41 | \$0.153 |
| ZeroClaw | 76.1 % | \$99 | \$0.372 |
| Meta-Harness | 74.9 % | \$13 | \$0.050 |
| GenericAgent | 71.5 % | \$12 | \$0.048 |

[Historical report and retry list](artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md) · [Price formula and token totals](docs/benchmark-kosten.md) (German)

**Coding smoke test.** Lukas passed [7/7 small Python tasks](artifacts/api-server/bench/swe/eigene/ergebnis.md).
The [tests](artifacts/api-server/bench/swe/eigene/aufgaben.mjs) and [reference solutions](artifacts/api-server/bench/swe/eigene/loesungen.mjs)
are in this repository. Use this set to check the coding pipeline. For a
comparison, start with the official [`verified_mini_50` split](artifacts/api-server/bench/swe/claw/README.md)
and identical settings for each agent. A mini run covers only Python.

The bar: **every important promise needs a counter-test.** Remove the defence,
and the test must fail. If it does not, it was not a test. Examples where
exactly that happened:

- The DNS-rebinding test first passed and proved nothing — the made-up name
  failed anyway. Now a real server runs on 127.0.0.1 and the fake claims
  `localhost` is public.
- The counter-test for unlocking did not bite because the fake released the lock
  on disconnect — as Postgres does. Now the explicit `pg_advisory_unlock` is
  required: behind a connection pooler the session is handed on, not ended.

---

## Current limits

Honest, because a system that sounds better than it is is more dangerous than
one with known gaps.

**Status of the points raised in external reviews**

| Point | Status |
|---|---|
| Resuming interrupted tasks | **Automatic, with a check first**: after a restart the interrupted run is detected (also a young one, at the moment it can be told apart from a run still finishing in the old process, at most ~30 min), closed, and a new run continues with the checkpoints of every tool step. It checks the actual state before repeating anything; actions with external effect that were cut off stay *unclear* until the owner resolves them |
| Fully autonomous code improvement | Limited **by design**: Lukas proposes changes, the owner merges them |
| Judging the value of its own goals | **Added**: goal balance — measured effort per goal next to the stated benefit, visible in the autonomous briefing |
| Screenshots sent to the model provider | **Switchable**: `LUKAS_BROWSER_BILDER=aus` or a domain block list |
| Tailored to the developer's company | **Fixed**: no owner data in the repository; setup wizard, profile and company knowledge per installation |
| Language | English and German interfaces. The [glossary](docs/GLOSSARY.md) maps German identifiers to their meaning. Existing stored keys and API routes stay compatible. |
| Security residual risks | Not public; reporting process in [SECURITY.md](SECURITY.md) |
| Restore tested in production | **Open** (see below); export, reset of personal data and re-import are tested against a real Postgres in CI |
| SSH/Docker integration | **Open**, simulated in tests (see below) |
| Market validation | **Open**: one operator in production so far |

**Security**

- **Stored credentials cannot be read back — not even by Lukas.** Values are
  AES-256-GCM encrypted in the database, the key lives in the environment
  (`LUKAS_TRESOR_SCHLUESSEL`); without it nothing is stored rather than stored
  in plain text. The API can create and delete them, not read them. Plans
  contain `{{PASSWORT}}`; substitution happens only inside the browser container.
- **The untrusted-content flag lives in memory.** It applies per conversation
  for a limited time and is lost on restart.
- **There are further known residual risks around telephony and
  authentication.** They are tracked, not spelled out here: an operating manual
  for attacks does not belong in a public README. Found one? See
  [SECURITY.md](SECURITY.md).

**Operations**

- **Several instances, one worker.** Emergency stop and per-conversation stop
  reach every instance at once over Postgres `LISTEN/NOTIFY`
  (`lib/instanz-bus.ts`; the 15-second database sync stays as a fallback).
  `LUKAS_ROLLE=web` instances serve requests without background work,
  `LUKAS_ROLLE=worker` runs autonomy, consolidation and callbacks; runs are
  additionally guarded by advisory locks. Still per instance: open SSE streams
  and parked call reasons, so a chat stream must stay on the instance it
  started on (sticky sessions).
- **Resumption continues the work, not the exact step.** An interrupted
  autonomous run is detected and closed (`lib/lauf-wiederaufnahme.ts`), and a
  new run starts automatically with its checkpoints, within about 30 minutes of
  the restart. It does not replay the old run step by step: an agent turn is a
  conversation with a model, not a numbered script, and effects have to be
  checked first. A cut-off email, SMS or command is not repeated until the
  owner clears it.
- **The shell and conversation sandbox depend on the droplet.** Both run over
  SSH. The optional [Development workspace](docs/engineering/RAILWAY-DEVELOPMENT.md)
  uses a separate Railway project and has its own budget and permissions.
- **Learning is narrow.** It learns from tool-call outcomes, chat ratings and —
  with supervision — reviewed checklists. Goal effort is measured, the benefit
  is Lukas' own statement unless the owner records an acceptance. It is not
  training: the model does not change, only its context.
- **Feelings are derived, not felt.** They differ because they stem from
  different situations, and they change behaviour. Whether anything is
  experienced, this code does not say — and does not claim.
- **Metrics are a comparison, not an alerting system.** There are 14-day time
  series (`lib/kennzahlen.ts`): tool error rate, tokens, cache rate, incidents,
  approvals. "Unusual" means today against the **median** of the previous days.
  Lukas gets the finding in its next autonomous run, the owner a notification —
  but nothing outside the dashboard, and no traces.
- **Duplicate delivery is ruled out for SMS, email and callbacks; for other
  external tools only the blind retry is.** SMS (message table), email
  (`lib/versandsperre.ts`) and scheduled callbacks reserve *before* the effect.
  Calls, browser actions, host commands and external MCP tools go through the
  action ledger: an interrupted attempt is *unclear* and is not repeated until
  the owner resolves it. A successful action may run again — the same input
  twice is often intended there.
- **Restore is rehearsable, not yet rehearsed in production.**
  `npm run backup:probe -w @workspace/db` dumps, restores into a throwaway
  database, compares row counts of every `lukas_*` table and reports the
  duration. It has been run locally, not yet against the Railway database.

**Testing**

- **SSH and Docker are still only simulated.** `npm run bench:integration`
  tests against real Postgres, real redirect chains, two real processes, a real
  browser and the whole token path against a real HTTP server. Missing: proof
  that a `docker exec` on the droplet answers the way the fake claims.
- **API contracts.** The [static check](artifacts/api-server/scripts/check-openapi.mjs)
  compares detected HTTP methods and paths with [OpenAPI](lib/api-spec/openapi.yaml).
  Authorization, payloads and live responses require separate tests.
- **Dashboard.** Tests cover approvals, emergency stop, reply drafts and usage
  records, among other flows. Line coverage is partial.
- **External review.** Independent security and reliability reports are still
  outstanding. The [review procedure](docs/engineering/INDEPENDENT-REVIEW.md)
  covers isolation, restarts, evidence checks and backup recovery.
- **"Done" has only just started to be counted.** Thumbs up/down in chat now
  books an acceptance of the corresponding task, so tokens per *successfully
  completed* task become measurable. Autonomous runs and phone calls are not
  accepted yet. For coding, see the Python smoke test and
  [Claw-SWE-Bench instructions](artifacts/api-server/bench/swe/claw/README.md)
  under [How it is tested](#how-it-is-tested).

**Functional**

- **`browser_do` does not guess.** It needs a CSS selector or visible text; a page
  that obscures both is not operated reliably.
- **Screenshots go to the model provider — unless switched off.** Password
  fields are cleared before capture and restored afterwards, so the password is
  not in the image; everything else on the page is. `LUKAS_BROWSER_BILDER=aus`
  sends no screenshots at all, `LUKAS_BROWSER_BILDER_SPERRE=bank.example,…`
  none for those domains (Lukas then works from page text only).
- **Inbound SMS deliberately trigger nothing.** They are stored and reported to
  the owner, nothing more. An SMS is not authenticated; only the network claims
  the sender number. Whoever could trigger something here would hold a remote control.
