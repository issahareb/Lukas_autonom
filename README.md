# L.U.K.A.S.

English · [Deutsch](README.de.md)

L.U.K.A.S. is a self-hosted AI agent for recurring work. Give it a goal, connect
a model and choose which actions need your approval. The dashboard shows what
it did, what it spent and which decisions are yours.

> **Example** · “Every Monday, check open enquiries against our price list.
> Draft replies, flag missing prices and wait for me to approve each email.”

[Install](#running-it) · [Capabilities](#what-it-can-do) · [Results](#how-it-is-tested) · [Independent review](#independent-review) · [Limits](#current-limits)

## Running it

**Just checking the evidence?** [Recalculate the public results](#how-it-is-tested)
without installing L.U.K.A.S. or connecting a model.

Download [install.sh](https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh)
onto a private Linux machine or use the [file in your checkout](install.sh).
Review the script and run it from its directory. It can install Docker, start
PostgreSQL and create credentials. On macOS start Docker Desktop first. On Windows use
[WSL 2 with Docker integration](https://docs.docker.com/desktop/features/wsl/).

```bash
bash install.sh
```

1. Open the dashboard URL printed by the installer. Save the first login token privately.
2. Choose English, German or automatic language selection. A fresh installation starts with empty memory.
3. Before connecting a provider, [check data flows and spending limits](#current-limits).
   Try a synthetic enquiry first. Verify the approval settings before enabling real email.

[Manual setup, updates and rollback](docs/operations/README.md) · [Offline development](docs/engineering/OFFLINE-REVIEW.md) · [Configuration](.env.example)

## What it can do

- **Follow up on work.** Schedule goals, recall earlier decisions from PostgreSQL
  and continue from checkpoints. An interrupted external action can require a
  decision before another attempt.
- **Use tools.** Read documents, browse the web, delegate to specialist agents,
  run code in a configured sandbox and prepare replies. The [tool policy](artifacts/api-server/src/lib/policy.ts)
  checks permissions before execution. The dashboard includes an emergency stop.
- **Work with a team.** [Enterprise](services/enterprise/README.en.md) is a
  separate evaluation service with roles, document access and one installation per
  customer. The default limits are 40 jobs per day, 10 per person and 3 concurrent
  jobs. The optional account limit is separate.

[Feature and code map](docs/operations/README.md#capabilities) · [Architecture](docs/ARCHITEKTUR.md) · [Documentation](docs/README.md)

## How it is tested

**These are project measurements. Independent replication is pending.**
From a checkout, use Python 3.11 or later to check both READMEs and recompute
the published tables. No API key, network, Docker or model calls are needed.

```sh
python3 scripts/check_docs.py
```

[What the check establishes](docs/benchmarks/README.md) · [Independent evaluation request](https://github.com/TokenRhythm/claw-swe-bench/issues/5)

### Claw-SWE-Bench

**One fixed `xhigh` run** with DeepSeek V4.1 Flash via OpenRouter
on 19 December 2026. All three rows describe the same 350 attempts. The original grader
result is the baseline. Three missing patches count as unsolved there.

<!-- results:claw -->
| Scoring of the same run | Solved | Rate |
|---|---:|---:|
| Original grader | **270/350** | **77.1%** |
| Patch recheck | 277/350 | 79.1% |
| With extra cases | 282/350 | 80.6% |

Rechecking unchanged patches after fixing test conditions added 7 passes. The supplementary row also counts
2 parser discrepancies and 3 recovered patches. The [350 rows](docs/benchmarks/claw-swe-xhigh-2026-12-19/results.csv)
are public. Patches, transcripts and test logs are private, so readers can
check the totals but cannot independently grade the patches from this table.

OpenRouter reported **USD 16.07**. The common token formula gives **USD 24.37**
for the same run. Both exclude infrastructure.
[Protocol, changes and costs](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md)

**Earlier adaptive run** · Only totals survive. The rented server was deleted
with its per-task evidence. [Run history](artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md)

<!-- results:adaptive -->
| Stage | Solved | Rate |
|---|---:|---:|
| First pass | 278/350 | 79.4% |
| After 16 credit-related retries | 289/350 | 82.6% |

The [published comparison](https://claw-swe-bench.github.io/) averages 3 fixed
`xhigh` runs. Neither L.U.K.A.S. run establishes a ranking. The
[7/7 in-repository Python tasks](artifacts/api-server/bench/swe/eigene/ergebnis.md)
are a smoke test with visible tests and solutions.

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

### Reliability

[Three parallel checks](docs/engineering/six-hour-checks/README.md) over 6 hours
covered access rules and 36 planned restarts. The 65,754 HTTP responses include
22,823 expected denials and conflicts. The [observations](docs/engineering/six-hour-checks/observations.csv)
use synthetic data. Production uptime, peak load and recovery after server loss
remain unverified. [Coverage and memory tests](docs/benchmarks/README.md#engineering-checks)

## Independent review

I develop L.U.K.A.S. on an iPhone 13 Pro Max using cloud environments and rented
servers. I have no computer or server of my own. I would welcome an independent
team running the [pinned adapter](artifacts/api-server/bench/swe/claw/README.md)
and sharing every outcome, including failures, under its own name.

Start with the [independent review protocol](docs/benchmarks/README.md#independent-run).
A `verified_mini_50` pilot covers Python only. A complete comparison needs
3 full runs with fixed settings. Live runs require a separate budget.

## Current limits

- **Privacy.** Self-hosting keeps the application under your control. External
  providers can receive prompts, documents and browser screenshots. Set
  `LUKAS_BROWSER_BILDER=aus` to stop screenshots. Page text can still leave the host.
- **Untrusted content.** For identifiable chats and jobs, PostgreSQL keeps a
  time-limited marker across restarts. By default, selected actions require
  extra approval for 30 minutes. Some contexts have only in-memory protection.
  Stored information has no universal record of origin.
- **Spending.** The daily autonomous token stop defaults to off.
  Configure [spending controls](docs/operations/README.md#before-connecting-a-provider)
  and provider limits before unattended use. Model charges and hosting costs are separate.
- **Assurance.** Independent security review and a production restore drill are
  still open. Use test data for evaluation. [Security policy](SECURITY.md) ·
  [Review and recovery procedure](docs/engineering/INDEPENDENT-REVIEW.md)

## License

Created by **Issa Hareb** ([issahareb.me](https://issahareb.me)).
Original source code is [AGPL-3.0-only](LICENSE). Preserve attribution under
section 7(b) as described in [NOTICE](NOTICE). Third-party work, names, logos
and media retain their own terms, including [Manrope](artifacts/lukas-ui/public/fonts/OFL-Manrope.txt).

Some engineering notes, identifiers and model instructions remain in German.
[Contribute](CONTRIBUTING.md) · [Code glossary](docs/GLOSSARY.md)
