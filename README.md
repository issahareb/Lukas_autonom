# L.U.K.A.S.

English · [Deutsch](README.de.md)

**L.U.K.A.S. (Lukas) is an open-source autonomous AI assistant developed by [Issa Hareb](https://issahareb.me), founder of [Hareb Digital](https://hareb.digital/en/) in Essen, Germany.** Lukas can take calls, compare documents and draft replies. You decide which actions need approval and can review the outcome in the dashboard.

Lukas can delegate work to specialist agents, recall decisions from PostgreSQL and use a browser for authorised tasks. [Try four simulated tasks without signing in](https://hareb.digital/en/lukas/#demo).

> **Example** · “Every Monday, check open enquiries against our price list.
> Draft replies, flag missing prices and wait for me to approve each email.”

**[Watch the 30-second demo](docs/demo/approval.mp4?raw=true)** · [Features](#what-it-can-do) · [Install Personal](#running-it) · [Evaluate Lukas](#independent-review) · [Results](#benchmark-results) · [License](#license)

## Where to start

| I want to… | Start here |
|---|---|
| Try an approval without a model key | [Local checkout demo](#try-a-checkout) |
| Use my own model and data on my server | [Personal](#personal-in-practice) |
| Use Lukas on my iPhone | [iPhone app](#iphone-app) |
| Sign in on my iPhone or use an invitation | [Cloud accounts](#cloud-accounts) |
| Analyse files in an isolated Linux workspace | [Cloud computer](#cloud-computer) |
| Set up a team with document permissions | [Enterprise](#enterprise-and-other-options) |
| Build my own application | [Core modules under Apache-2.0](lib/lukas-core/PORTABLE.md) |

## iPhone app

L.U.K.A.S. has a [native iPhone app](apps/ios/README.md) in English and German. It is in testing on TestFlight, by invitation, and **not in the App Store yet**. The source code is in this repository.

- **Chat** with files, photos, charts, calculators with sliders and routes that open in the maps app.
- **Decide** what Lukas may do. Approvals, his questions and the emergency stop are one tap away.
- **Look into his memory** and fly through his brain. Goals and jobs have a page of their own.
- **Talk with him** by voice when your own server has an OpenAI key.
- **Get a notification** when a decision waits or an answer is done. It never says what it is about.
- **Open every page of the dashboard** of your own server inside the app, from the studio to the plugins.

It connects to your own Personal server, or to an account if the build is [configured for Cloud](#cloud-accounts). You can look around before you sign in. The built-in demo uses fictional data.

## What it can do

### Personal in practice

Personal runs for one person on a server you control. Connect a [local model or a provider with your own API key](docs/model-routing.md). Lukas [checks tool permissions](artifacts/api-server/src/lib/policy.ts) before acting. The dashboard includes an emergency stop.

- **Use tools.** Read documents, delegate research to specialist agents and run code in a configured sandbox. Check the [tool policy](artifacts/api-server/src/lib/policy.ts) before granting access.
- **Plan the day.** [Open your daily overview](docs/engineering/PERSONAL-DAY.md) to see callbacks, pending approvals and scheduled work without a model call.
- **Check a claim.** [Research a public question](docs/engineering/RESEARCH.md) and see which sources Lukas actually read.
- **Track the business.** [Choose dashboard widgets](artifacts/lukas-ui/HOME_WIDGETS.md) for revenue and ad performance from a CSV or a scheduled feed.
- **Handle customer requests.** Draft a reply from a [website chat](docs/engineering/VISITOR-WIDGET.md) or [phone call](docs/TELNYX.md), then review the [daily report](artifacts/api-server/src/lib/daily-report.ts).

<details>
<summary>Plugins, messaging and delivery reports</summary>

- **[Connect plugins](artifacts/lukas-ui/PLUGINS.md).** 33 familiar services such as Gmail, Google Calendar, Notion, Canva and Stripe, sorted by what fits you. Each one explains itself, offers prompts for a new chat and asks before every change. More services are in the official MCP Registry. Google needs an app of your own once, and campaign changes are off by default. [Connect Google on mobile or desktop](artifacts/lukas-ui/PLUGINS.md#connect-google-on-an-iphone-or-desktop).
- **Check customer commitments.** Connect WhatsApp, email, [SMS with delivery reports](docs/engineering/SMS-DELIVERY.md), [website chat](docs/engineering/VISITOR-WIDGET.md) or
  [telephony](docs/TELNYX.md). The [number check](artifacts/api-server/src/lib/fact-check.ts)
  can replace unsupported prices, percentages or deadlines in website chat.
  On a call it flags them for review after they have been spoken.
- **Check completed actions.** L.U.K.A.S. [checks tool receipts](artifacts/api-server/src/lib/action-receipts.ts)
  for common English and German claims about outgoing messages.
  Mail server acceptance still leaves delivery unconfirmed.
  A [daily report](artifacts/api-server/src/lib/daily-report.ts) summarizes actions, approvals and usage.
  [Recurring errors](artifacts/api-server/src/lib/self-repair.ts) can lead to [proposed fixes for review](docs/engineering/CODE-PROPOSALS.md).

[Connect Telegram for private chat](docs/operations/telegram.md) (optional).
[Connect a ChatGPT plan in the dashboard](services/chatgpt/README.md) (text task preview).

</details>

<details>
<summary>Memory, specialist agents and interrupted tasks</summary>

- **Follow up on work.** Schedule goals, recall earlier decisions from PostgreSQL
  and use saved steps to guide recovery. An interrupted external action can require a
  decision before another attempt. The [goal report](artifacts/api-server/src/lib/goal-summary.ts)
  shows measured effort alongside the agent’s estimate of the benefit.

- **Coordinate specialists.** Personal can draw on [more than 40 tools](artifacts/api-server/src/lib/lukas-tool-catalog.ts)
  and [9 built-in roles](artifacts/api-server/src/lib/subagent-profiles.ts), from
  research to code review. [MCP](artifacts/api-server/src/lib/mcp.ts) can connect additional tools.
  [Review connector permissions](docs/engineering/CONNECTOR-CONTRACTS.md) before granting tools.
- **Choose a model for each task.** [Model routing](docs/model-routing.md)
  supports hosted providers and local endpoints. Reasoning effort and the
  context window can adapt to the task. [How usage is managed](docs/prompt-optimization.md)
- **Learn from feedback.** A knowledge graph connects facts. Past versions remain
  available when a fact changes. Repeated workflows can become [skill drafts](docs/engineering/SKILL-EVIDENCE.md).
  In Personal, [limit a reply correction to one topic or pause it](docs/engineering/PERSONAL-CORRECTIONS.md).
  The operator starts a trial. New learned procedures stay out of prompts during evaluation.
  [Review the evidence](docs/engineering/VERIFIED-ANSWERS.md) or restore the previous release from Skills.
  The [emotion engine](artifacts/api-server/src/lib/emotion-engine.ts) turns events such as repeated failures into guidance for the next step.

</details>

<details>
<summary>Studio, video analysis and media export</summary>

- **Studio.** In Studio, use Higgsfield to create images and videos with models such as Nano Banana Pro, Kling and Seedance.
- **[Make a motion video from a website](docs/motion-videos.md).** Name a company or product address in Personal chat. Lukas analyses the offer, writes the script, animates it, adds sound and cuts the MP4. Only Claude Opus 5.6 or newer, or GPT Astra 6.3 or newer, may do this. He asks first and names the model below the film.
- **[Review a video](docs/engineering/VIDEO-ANALYSIS.md).** Attach up to 128 MiB in Personal chat. Choose sampled frames, all frames or a detailed crop. Lukas includes the full audio tracks and shows progress for both picture and sound. Model charges can add up quickly.
- **[Save or convert media](docs/engineering/MEDIA-EXPORT.md).** Paste a public video link or attach your own clip in Personal chat. Save the original, MP3, M4A or MP4 without a model call. YouTube, TikTok and Instagram links require a permitted, directly accessible media file.

</details>

### Cloud accounts

The [Cloud service](services/cloud/README.md) runs one application server for multiple accounts. Each person has their own chats, files and memory. The operator configures the model providers. People can add [their own provider key](services/cloud/README.md#own-api-keys) if the operator allows it.

**Testing by invitation.** Redeem a [single-use code](services/cloud/README.md#invitations) in the same app. The invitation grants a plan for a limited time. The plan and the features enabled by the operator determine what you can use.

### Cloud computer

With this option enabled, each **Pro or Max account** gets an isolated Linux workspace. Guest and Free sessions have no computer. The workspace runs code and processes files. It does not include a dedicated app server, a graphical IDE or a remote desktop.

> **In chat with a CSV attached** · “Group sales by month, flag missing amounts and send me an Excel file with a chart.”

Lukas starts the computer on demand (2 vCPUs, 4 GB RAM) and returns the file in chat. Each model-generated command runs without network access for up to four minutes.

**Keep important files.** Lukas saves the disk on Railway before shutdown so later chats on the same account can reuse files. The account export excludes the disk. Download important files before clearing the workspace or deleting the account. The service removes inactive workspaces after 180 days.

<details>
<summary>For operators · Railway setup and billing</summary>

Use a [separate Railway project with an empty environment](services/cloud/README.md#a-computer-for-every-account). Set `LUKAS_CLOUD_COMPUTER_TOKEN` and `LUKAS_CLOUD_COMPUTER_ENVIRONMENT` on the Cloud service. Railway bills the operator for usage. Compute also counts toward the account’s [plan allowance](docs/cloud-plans.md).

</details>

### Enterprise and other options

Each organization runs a [separate Enterprise service](services/enterprise/README.en.md) with its own database, roles and document permissions. [Set up with Docker Compose](compose.enterprise.yaml) or [embed a case panel](docs/engineering/EMPLOYEE-PANEL.md) in a staff application.

- **Try Enterprise.** [Explore the sample company](https://lukas-enterprise-demo-production.up.railway.app/demo) or
  [bring your own test data](https://lukas-enterprise-demo-production.up.railway.app/demo/own). Both browser demos reset on
  reload. Only confirmed model requests incur provider charges. For real accounts,
  use the [dedicated workspace guide](services/enterprise/README.en.md#docker-compose).

- **[Private development](docs/engineering/RAILWAY-DEVELOPMENT.md).** Test prototypes with synthetic data in optional Railway Sandboxes. Review browser evidence and download the accepted revision. Railway bills sandbox use separately.

[Feature and code map](docs/operations/README.md#capabilities) · [Architecture](docs/ARCHITECTURE.md) · [Security model](docs/SECURITY-MODEL.md) · [Documentation](docs/README.md)

## Try a checkout

Try the approval flow with a fictional order. The demo uses Chromium, the real approval policy and a temporary database. It needs no Docker, account, model key or payment details.

From a fresh checkout with Node.js 22.21 or later and npm 10 or later, run the following. The first two commands download dependencies.

```bash
npm ci --no-audit --no-fund
npx playwright install chromium
npm run demo:approval
```

Open the printed loopback address. Select **Request order → Take over browser** and inspect delivery details. Decline to keep the shop at zero orders or approve once to see a single entry in the [action ledger](artifacts/api-server/src/lib/action-ledger.ts).

The [demo guide](scripts/approval-demo/README.md) also covers the **Email test**, which checks permissions without placing a call.

## Running it

**Personal** · [Download the setup guide](https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/docs/operations/install.html) and open it locally in a browser. For the command line, use Bash, `curl` and Docker Compose 2.24 or newer.

The default installer requires a published stable release. If none is available, it stops before setting up Docker. Only use `LUKAS_REF=main bash install.sh` if you intend to run development code. Download the current installer before each update.

<details>
<summary>Install on Windows, macOS, Linux or a VPS</summary>

- **Windows** · Set up [WSL 2](https://learn.microsoft.com/windows/wsl/install) and [Docker Desktop](https://docs.docker.com/desktop/features/wsl/). Enable WSL integration for Ubuntu and open the Ubuntu terminal.
- **macOS** · Install [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/), start the app and open Terminal.
- **Linux or VPS** · Open a Bash shell. The [installer](install.sh) can install Docker if needed.

### Download and install

In an empty directory, save [install.sh](https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh)
with the following command. Skip the download if you already have the script in a checkout.

```bash
host=raw.githubusercontent.com
repo=issahareb/Lukas_autonom
base=https://$host/$repo/main
curl -fsSLo install.sh \
  "$base/install.sh"
```

Read the saved script before running it. It starts L.U.K.A.S., PostgreSQL and an isolated Playwright service,
creates credentials and stores them in `.env` under `$HOME/lukas` or `/opt/lukas`
for root. Use `lukas.env` in that directory for your own settings.

```bash
bash install.sh
```

### First sign-in and remote access

1. Save the login token shown once in the terminal. Keep it and `.env` private.
2. On the same machine, open `http://127.0.0.1:8080`. For a VPS, set up HTTPS
   or forward local port `8080` to `127.0.0.1:8080` on the server in your SSH app.
   Keep the tunnel open while using the browser on your phone.
3. Choose English, German or automatic language selection. The setup wizard
   starts with empty memory and asks for your profile and model provider.
   [Check data flows and spending limits](#current-limits) before connecting
   a model. Test approvals with a fictional enquiry before enabling real email.

</details>

<details>
<summary>HTTPS, manual setup, updates and rollback</summary>

**Using your own domain?** Point its DNS record at the server and allow ports
80 and 443. Replace the example hostname and use this command in place of
the default start command. [HTTPS and installer settings](docs/operations/README.md#installation)

```bash
LUKAS_DOMAIN=app.example.org \
  bash install.sh
```

### Other ways to run it

- **[Manual Docker Compose](docs/operations/README.md#docker-compose).** In a separate
  checkout, set a random alphanumeric `POSTGRES_PASSWORD` in `.env` before the first
  `docker compose up -d`. Keep the data volumes. [Compose file](docker-compose.yml)
- **[From source](docs/operations/README.md#development).** Use Node.js 22.21 or newer
  and npm 10 or newer. Install dependencies with `npm ci`. For a single-user
  PGlite test, leave `DATABASE_URL` unset and run `npm run build` followed by
  `npm run start:local`. The default local port is `5000`. [Local data and upgrades](docs/operations/README.md#local-trial)
- **[Updates and rollback](docs/operations/README.md#updates-and-recovery).**
  Back up the database, data directory and secrets first. Run the reviewed
  installer again with the same account and options. Rollback checks a separate
  copy of the previous database. Pending or changed actions block the switch.

</details>

[Operator guide](docs/operations/README.md) · [Configuration](.env.example) · [Offline development](docs/engineering/OFFLINE-REVIEW.md) · [Check results without installing](#how-it-is-tested)

## Current limits

- **Privacy.** Self-hosting keeps the application under your control. External
  providers can receive prompts, documents and browser screenshots. Set
  `LUKAS_BROWSER_BILDER=aus` to stop screenshots. Page text can still leave the host.
- **Spending.** In Personal, paid background work requires an approved [monthly amount](docs/engineering/BUDGET.md#monthly-budget).
  He stops at that amount and reports waiting tasks.
  You can approve a free local model instead. Interactive requests can still incur charges.
  Configure [provider limits](docs/operations/README.md#before-connecting-a-provider) separately.
- **Assurance.** Independent security review and a production restore drill are
  still open. Use test data for evaluation. [Security policy](SECURITY.md) ·
  [Review and recovery procedure](docs/engineering/INDEPENDENT-REVIEW.md)

<details>
<summary>How Personal treats external content and company knowledge</summary>

- **Untrusted content.** PostgreSQL keeps a marker across restarts for each
  identifiable chat or job. Unidentified contexts share a protective marker.
  For identified chats and jobs, selected actions require extra approval without a time limit. The shared fallback defaults to 30 minutes.
  Stored information has no universal record of origin.
- **Company knowledge.** New entries and imports start internal. Choose which entries
  customers can see. Review older entries separately. The upgrade keeps existing
  sharing choices. Withdrawal affects new prompts and cannot recall data already sent.

</details>

## Independent review

### For independent reviewers and pilot companies

**Evaluation proposal** · [Deutsch (PDF)](docs/evaluation/LUKAS-Evaluation-DE.pdf) · [English (PDF)](docs/evaluation/LUKAS-Evaluation-EN.pdf)

The project team prepared these materials. Independent evaluation by Fraunhofer FIT remains open.

- **Technical reviewers** · [Start without a key or model](docs/evaluation/START.md) and follow the [review procedure](docs/evaluation/README.md).
- **Pilot companies** · [Try twelve tasks](docs/evaluation/USER-STUDY.md) and [track time, errors and costs](docs/engineering/BUSINESS-PILOT.md).
- **Operations teams** · [Review the evaluation materials](docs/engineering/FIT-REVIEW.md) and the [Ubuntu endurance test protocol](docs/engineering/UBUNTU-30-DAYS.md).

<details>
<summary>Review kit, benchmark preparation and replication protocol</summary>

[Download logs and blank score sheets (ZIP)](https://raw.githubusercontent.com/issahareb/Lukas_autonom/326c6d365f605479994154a3cdb0fce80672096c/LUKAS-Review-Kit.zip) · [Pinned adapter](artifacts/api-server/bench/swe/claw/README.md)

[Prepare a benchmark from a public link](https://issahareb.github.io/Lukas_autonom/prepare/) on Windows, macOS or Linux.
Download and verify the source for Claw-SWE, τ² or WildClaw without an account,
API key or model call. Read the [source preparation guide](bench/README.md) or
[connect a model you control](bench/REVIEW.md). Running and grading are separate steps.
You can also [prepare a public JSON or JSONL question file](https://issahareb.github.io/Lukas_autonom/prepare/#questions)
from GitHub or [Hugging Face](https://issahareb.github.io/Lukas_autonom/prepare/#ifeval)
without running code from its repository. If you have only a project URL,
[choose a file from its current revision](https://issahareb.github.io/Lukas_autonom/prepare/#project).

Start with the [independent review protocol](docs/benchmarks/README.md#independent-run).
A `verified_mini_50` pilot covers Python only. A complete comparison needs
3 full runs with fixed settings. Live runs require a separate budget.

</details>

## Benchmark results

**21 December 2026 · Self-reported.** Select a benchmark to open its report.

<!-- benchmark-index -->
| Benchmark | Result | USD |
|---|---:|---:|
| [WildClawBench · GLM-5](docs/benchmarks/wildclaw-glm5-2026-12-21/README.md) | 48.435% · 60 tasks | ≈9.48 |
| [τ²-Bench · DeepSeek](docs/benchmarks/tau2-2026-12-21/README.md) | 242/278 · 87.05% | 1.97 |
| [τ²-Bench · GPT-4.1](docs/benchmarks/tau2-2026-12-21/README.md) | 180/278 · 64.75% | 9.73 |
| [Claw-SWE-Bench · xhigh](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md) | 277/350 · 79.1% | 16.07 |

WildClawBench awards partial credit. For τ²-Bench (Tau2-Bench, Exgentic) the rows name the simulated customer. The agent used DeepSeek V4.1 Flash in both runs and its output limit changed. Claw-SWE-Bench includes technical rechecks of unchanged patches. Costs exclude hosting.

[All results](https://issahareb.github.io/Lukas_autonom/) · [Data (JSON)](benchmarks.json) · [Verify offline](docs/benchmarks/README.md)

## How it is tested

Check the published numbers locally or expand the methods below. A successful check confirms agreement with the project records. Independent replication is still open.

### Check the figures offline

From a checkout, use Python 3.11 or later to check both READMEs and recompute
the published tables. No API key, network, Docker or model calls are needed.

```sh
python3 scripts/check_docs.py
```

[What the check establishes](docs/benchmarks/README.md) · [Independent evaluation request](https://github.com/TokenRhythm/claw-swe-bench/issues/5)

<details>
<summary>Claw-SWE-Bench · Grading and technical rechecks</summary>

### Claw-SWE-Bench

**The latest run used exactly one agent attempt per task.**
Both runs used DeepSeek V4.1 Flash.

<!-- results:claw -->
| Run | First grading | Final count |
|---|---:|---:|
| `xhigh` | 270/350 (77.1%) | **277/350 (79.1%)** |
| Adaptive | 278/350 (79.4%) | 289/350 (82.6%) |

**19 December 2026 · Fixed `xhigh`.** Technical failures led to
20 grading checks on 16 tasks. Rechecking unchanged patches after
repairing test conditions added 7 passes, with **no further model calls**.
The [350 results](docs/benchmarks/claw-swe-xhigh-2026-12-19/results.csv)
allow a recount. Patches, transcripts and logs remain private.

OpenRouter reported **USD 16.07**. The common token formula gives **USD 24.37**
for the same run. Both exclude infrastructure.
[Cost per pass](docs/benchmark-costs.md) · [Review of the 7 passes and 5 separate cases excluded above](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md)

**Earlier adaptive run.** A credit interruption led to 16 new agent attempts.
Only [aggregate results](artifacts/api-server/bench/swe/claw/results/lukas-v3-350-1.md)
survive. The task records were lost when the rented server was deleted.

The [published comparison](https://claw-swe-bench.github.io/) averages 3 fixed
`xhigh` runs. Neither L.U.K.A.S. run establishes a ranking. The
[7/7 in-repository Python tasks](artifacts/api-server/bench/swe/smoke/result.md)
are a smoke test with visible tests and solutions.

</details>

<details>
<summary>τ²-Bench · Customer models and output limits</summary>

### τ²-Bench

L.U.K.A.S. used DeepSeek V4.1 Flash as the agent in Retail, Airline and Telecom.
With DeepSeek V4.1 Flash simulating the customer it solved **242/278 (87.05%)**
for **USD 1.97**. With GPT-4.1 as customer it solved **180/278 (64.75%)** for
**USD 9.73**. The totals include 1 and 2 ungraded cases respectively.
The agent's output limit also changed. The comparison with Stampim and the
public Exgentic results is unofficial.
[Report and comparison](docs/benchmarks/tau2-2026-12-21/README.md) · [Both runs by case](docs/benchmarks/tau2-2026-12-21/cases.csv)

</details>

<details>
<summary>WildClawBench · Three runs and replacement attempts</summary>

### WildClawBench

**Third run with GLM-5.** L.U.K.A.S. averaged **48.435% across 60 tasks** with
Brave search and additional media tools. All 12 zeros count, including 3
timeouts. Recorded model costs plus search at list price came to **USD 9.48**.
One unsettled request brings the upper bound to **USD 9.662423**. The report
documents technical recoveries and the replacement audio judge.
[Report and accounting](docs/benchmarks/wildclaw-glm5-2026-12-21/README.md) · [Paired scores](docs/benchmarks/wildclaw-glm5-2026-12-21/results.csv)

**Previous run with GLM-5.** L.U.K.A.S. averaged **46.508% across 60 tasks**
in our second run, up from 33.045%. Provider charges were **USD 9.50** including
graders and interrupted attempts. This self-reported result uses a replacement
audio judge on one task and five technical restarts. Simulating the reported
[audio grading failure](https://github.com/InternLM/WildClawBench/issues/65)
would give 45.922% overall. [Independent review requested](https://github.com/InternLM/WildClawBench/issues/68).
[Report and methodology](docs/benchmarks/wildclaw-glm5-2026-12-20/README.md) · [All 60 scores](docs/benchmarks/wildclaw-glm5-2026-12-20/results.csv)

</details>

<details>
<summary>Grok · Cost per correct answer</summary>

### Grok 4.7

Synthetic business decisions. Savings are **API cost per correct answer**
against Grok choosing its own reads. The cost includes failed decisions.

<!-- results:grok -->
| Correct | Run 1 | Run 2 |
|---|---:|---:|
| Grok | 196/200 | 82/90 |
| Prefetch | 195/200 | 81/90 |
| L.U.K.A.S. | 196/200 | 80/90 |

**[Run 1](docs/benchmarks/grok-4.7/README.md)** tested 100 cases with known records
twice. Calls fell from 600 to 200. Savings were **28.0%** against Grok and an
uncertain **2.66%** against simple prefetch. Total elapsed time rose **5.6%**.

**[Run 2](docs/benchmarks/grok-4.7-dynamic/README.md)** used an experimental
extension for dynamic cases. After an interrupted attempt, one restart
completed. Across all 90 cases Grok got 2 more answers right. L.U.K.A.S.
saved **26.5%** per correct answer against Grok and an uncertain **2.5%**
against simple prefetch.

**Subset of Run 2** · On choices or updates, Grok and L.U.K.A.S. each passed
**56/60** and simple prefetch passed **54/60**. The planned primary comparison
against simple prefetch gave an uncertain **4.4%** saving. The **31.8%** saving
against Grok applies only to this subset.
[Decision records](docs/benchmarks/grok-4.7-dynamic/decisions.csv)

</details>

### Reliability

[Three parallel checks](docs/engineering/six-hour-checks/README.md) over 6 hours
covered access rules and 36 planned restarts. The 65,754 HTTP responses include
22,823 expected denials and conflicts. The [observations](docs/engineering/six-hour-checks/observations.csv)
use synthetic data. Production uptime, peak load and recovery after server loss
remain unverified. [Coverage and memory tests](docs/benchmarks/README.md#engineering-checks)

## License

The [Core](lib/lukas-core/README.en.md) is available under [Apache-2.0](lib/lukas-core/LICENSE).
Run `npm run pack:core` after `npm ci` to build the [standalone modules](lib/lukas-core/PORTABLE.md)
for integration into your own products. See the [Core notice](lib/lukas-core/NOTICE).

The full application and Enterprise remain [AGPL-3.0-only](LICENSE).
Preserve attribution under section 7(b) as described in [NOTICE](NOTICE).
Third-party work, names, logos and media retain their own terms, including [Manrope](artifacts/lukas-ui/public/fonts/OFL-Manrope.txt).

<details>
<summary>Distribution, video dependencies and source access</summary>

See [distribution, source access and video setup](DISTRIBUTION.md).
Native npm video analysis needs FFprobe alongside FFmpeg. Use PATH or an absolute
FFMPEG_BIN path. Standard application containers include Debian FFmpeg and
its matching source archive.

</details>

**Maintainer** · [Issa Hareb](https://issahareb.me) develops L.U.K.A.S. on an iPhone 13 Pro Max using rented servers. Please include failed tasks when publishing an independent replication.

Some engineering notes, identifiers and model instructions remain in German.
[Contribute](CONTRIBUTING.md) · [Code glossary](docs/GLOSSARY.md)
