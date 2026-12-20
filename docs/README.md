# Documentation

For setup, provider access, spending and recovery see the operating guides in
[English](operations/README.md) and [Deutsch](operations/README.de.md).
For results, start with [what you can verify offline](benchmarks/README.md).

Start with the operator and review guide in [English](engineering/OFFLINE-REVIEW.md)
or [Deutsch](engineering/OFFLINE-REVIEW.de.md). The [glossary](GLOSSARY.md)
explains common German terms and the English aliases available in code.
See the [contribution guide](../CONTRIBUTING.md) for a first change and the
[independent review procedure](engineering/INDEPENDENT-REVIEW.md) to check a release.
Several detailed guides remain in German.

## Architecture and decisions

| Document | What it covers |
|---|---|
| [ARCHITEKTUR.md](ARCHITEKTUR.md) | System overview with diagrams |
| [architektur-entscheidungen.md](architektur-entscheidungen.md) | What was built, what was decided differently, and why |
| [SICHERHEITSMODELL.md](SICHERHEITSMODELL.md) | Trust boundaries, attacks, remaining risk |
| [Enterprise](../services/enterprise/README.en.md) | Deployment, seats, sign-in, permissions and recovery |
| [Shared core](../lib/lukas-core/README.en.md) | Key modules, boundaries and checks |
| [GLOSSARY.md](GLOSSARY.md) | German names in the code, in English |
| [projekt-kontext.md](projekt-kontext.md) | Project context in the canonical memory |
| [intelligence-v2.md](intelligence-v2.md) | Events and result checks for the personal agent |
| [zuverlaessige-auftraege.md](zuverlaessige-auftraege.md) | Reliable jobs: review from October 2026 |

## Models, context and cost

| Document | What it covers |
|---|---|
| [modellrouting.md](modellrouting.md) | Model routing and cost |
| [lokale-modelle.md](lokale-modelle.md) | Local and open models |
| [prompting-optimierung.md](prompting-optimierung.md) | Tool and context optimisation |
| [engineering/BRANCHES.md](engineering/BRANCHES.md) | Branch rules: `main` is the base; open lines not yet merged |
| [engineering/BUDGET.md](engineering/BUDGET.md) | Spending control in the shared model client |
| [fallstudie/](fallstudie/README.md) | Case study: verifiable token efficiency |

## Benchmarks

| Document | What it covers |
|---|---|
| [Evidence and independent review](benchmarks/README.md) | Offline checks, evidence limits and a [review template](benchmarks/REVIEW-RECORD.md) |
| [Claw-SWE-Bench](benchmarks/claw-swe-xhigh-2026-12-19/README.md) | Fixed-effort run, first verdicts, rechecks and supplementary cases |
| Grok 4.7 · [known records](benchmarks/grok-4.7/README.md) · [dynamic records](benchmarks/grok-4.7-dynamic/README.md) | Synthetic decisions and costs compared with two controls |
| [Access and restart tests](engineering/six-hour-checks/README.md) | Three concurrent local checks with synthetic data |
| [BENCHMARK.md](BENCHMARK.md) | LUKAS BENCH: own tasks and how they are scored |
| [benchmark-kosten.md](benchmark-kosten.md) | Claw-SWE-Bench cost by the leaderboard formula |
| [engineering/PAWBENCH.md](engineering/PAWBENCH.md) | PawBench pre-registration |
| [engineering/BENCH-PLAN.md](engineering/BENCH-PLAN.md) | Next benchmarks: TheAgentCompany, τ²-Bench, LongMemEval, own office cases |
| [../artifacts/api-server/bench/swe/](../artifacts/api-server/bench/swe/README.md) | SWE-bench adapter, runs and results |

## Channels and integrations

| Document | What it covers |
|---|---|
| [TELNYX.md](TELNYX.md) | Telephony via Telnyx |
| [telefon-audioqualitaet.md](telefon-audioqualitaet.md) | Phone audio quality |
| [telefon-owner-zugang.md](telefon-owner-zugang.md) | Owner access on the phone |
| [TELEFONNOTIZEN.md](TELEFONNOTIZEN.md) | Call notes and the call dashboard |
| [browser-ohne-vps.md](browser-ohne-vps.md) | Browser service without a VPS |
| [dashboard-eingaben.md](dashboard-eingaben.md) | Dashboard: reliable navigation and input |
| [website-activity.md](website-activity.md) | Website activity |
| [higgsfield-production-system.md](higgsfield-production-system.md) | Media production with Higgsfield |

## Reviews and handover

| Document | What it covers |
|---|---|
| [engineering/UEBERGABE.md](engineering/UEBERGABE.md) | Technical handover |
| [engineering/VERGLEICH.md](engineering/VERGLEICH.md) | Architecture comparison |
| [pr38-verification.md](pr38-verification.md) | Review of PR #38 (also imported by the enterprise demo) |

Raw results for the tool-routing evals: [tool-routing-results.json](tool-routing-results.json),
[tool-live-results.json](tool-live-results.json).
