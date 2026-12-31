# Documentation

**Independent evaluators** · [German PDF for Fraunhofer FIT](evaluation/LUKAS-Evaluation-DE.pdf) · [English PDF](evaluation/LUKAS-Evaluation-EN.pdf) · [Evidence and reviewer forms](evaluation/README.md)

For setup, provider access, spending and recovery see the operating guides in
[English](operations/README.md) and [Deutsch](operations/README.de.md).
For results, start with [what you can verify offline](benchmarks/README.md).
For a company evaluation, see [how to measure staff time, quality and total cost](engineering/BUSINESS-PILOT.md).

Start with the operator and review guide in [English](engineering/OFFLINE-REVIEW.md)
or [Deutsch](engineering/OFFLINE-REVIEW.de.md). The [glossary](GLOSSARY.md)
explains common German terms and the English aliases available in code.
See the [contribution guide](../CONTRIBUTING.md) for a first change and the
[independent review procedure](engineering/INDEPENDENT-REVIEW.md) to check a release.
The detailed English guides include translated historical reports. For current deployment settings, follow the operating guide.

## Architecture and decisions

| Document | What it covers |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | System overview with diagrams |
| [architecture-decisions.md](architecture-decisions.md) | What was built, what was decided differently, and why |
| [SECURITY-MODEL.md](SECURITY-MODEL.md) | Trust boundaries, attacks, remaining risk |
| [Enterprise](../services/enterprise/README.en.md) | Deployment, seats, sign-in, permissions and recovery |
| [Hosted Lukas](../services/cloud/README.md) | Sign-in with Apple, Google or e-mail, plans and subscriptions for the iPhone app |
| [Plans and prices](cloud-plans.md) | How the limits of the hosted plans were calculated |
| [Shared core](../lib/lukas-core/README.en.md) | Key modules, boundaries and checks |
| [motion-videos.md](motion-videos.md) | From a company website to a finished motion video, with script, animation, sound and cut |
| [wallet.md](wallet.md) | Sign-ins, cards and addresses that Lukas uses without seeing them |
| [GLOSSARY.md](GLOSSARY.md) | German names in the code, in English |
| [project-context.md](project-context.md) | Project context in the canonical memory |
| [intelligence-v2.md](intelligence-v2.md) | Events and result checks for the personal agent |
| [reliable-jobs.md](reliable-jobs.md) | Reliable jobs: review from October 2026 |

## Models, context and cost

| Document | What it covers |
|---|---|
| [model-routing.md](model-routing.md) | Model routing and cost |
| [local-models.md](local-models.md) | Local and open models |
| [prompt-optimization.md](prompt-optimization.md) | Tool and context optimisation |
| [engineering/RELEASING.md](engineering/RELEASING.md) | How a version is checked, published and withdrawn. Changes are listed in the [changelog](../CHANGELOG.md) |
| [engineering/BRANCHES.md](engineering/BRANCHES.md) | Branch rules: `main` is the base; open lines not yet merged |
| [engineering/ACTION-EVIDENCE.md](engineering/ACTION-EVIDENCE.md) | Action evidence, recovery and approval boundaries |
| [engineering/SIGNED-ORDERS.md](engineering/SIGNED-ORDERS.md) | Optional seller signatures and offline order review |
| [engineering/BUDGET.md](engineering/BUDGET.md) | Spending control in the shared model client |
| [case-study/](case-study/README.md) | Case study: verifiable token efficiency |

## Benchmarks

| Document | What it covers |
|---|---|
| [Evidence and independent review](benchmarks/README.md) | Offline checks, evidence limits and a [review template](benchmarks/REVIEW-RECORD.md) |
| [All L.U.K.A.S. benchmark results](https://issahareb.github.io/Lukas_autonom/) · [JSON](../benchmarks.json) | Latest measurements, cost definitions and per-task evidence |
| [WildClawBench · GLM-5](benchmarks/wildclaw-glm5-2026-12-21/README.md) | Third run, paired scores, media tools and grading exceptions |
| [τ²-Bench · Tau2-Bench on Exgentic](benchmarks/tau2-2026-12-21/README.md) | Retail, Airline and Telecom with two customer simulators |
| [Claw-SWE-Bench](benchmarks/claw-swe-xhigh-2026-12-19/README.md) | Fixed-effort run, first verdicts, rechecks and supplementary cases |
| Grok 4.7 · [known records](benchmarks/grok-4.7/README.md) · [dynamic records](benchmarks/grok-4.7-dynamic/README.md) | Synthetic decisions and costs compared with two controls |
| [Access and restart tests](engineering/six-hour-checks/README.md) | Three concurrent local checks with synthetic data |
| [BENCHMARK.md](BENCHMARK.md) | LUKAS BENCH: own tasks and how they are scored |
| [benchmark-costs.md](benchmark-costs.md) | Claw-SWE-Bench cost by the leaderboard formula |
| [engineering/PAWBENCH.md](engineering/PAWBENCH.md) | PawBench pre-registration |
| [engineering/BENCH-PLAN.md](engineering/BENCH-PLAN.md) | Agency cases, τ² conversation review and planned evaluations |
| [../artifacts/api-server/bench/swe/](../artifacts/api-server/bench/swe/README.md) | SWE-bench adapter, runs and results |

## Channels and integrations

| Document | What it covers |
|---|---|
| [TELNYX.md](TELNYX.md) | Telephony via Telnyx |
| [phone-audio-quality.md](phone-audio-quality.md) | Phone audio quality |
| [phone-owner-access.md](phone-owner-access.md) | Owner access on the phone |
| [PHONE-NOTES.md](PHONE-NOTES.md) | Call notes and the call dashboard |
| [browser-without-vps.md](browser-without-vps.md) | Browser service without a VPS |
| [web-search.md](web-search.md) | Web search: order, costs, searching with Google |
| [free-tokens.md](free-tokens.md) | Free OpenAI tokens for tests and public texts, separate from everything private |
| [dashboard-inputs.md](dashboard-inputs.md) | Dashboard: reliable navigation and input |
| [website-activity.md](website-activity.md) | Website activity |
| [higgsfield-production-system.md](higgsfield-production-system.md) | Media production with Higgsfield |

## Reviews and handover

| Document | What it covers |
|---|---|
| [engineering/HANDOVER.md](engineering/HANDOVER.md) | Technical handover |
| [engineering/COMPARISON.md](engineering/COMPARISON.md) | Architecture comparison |
| [pr38-verification.md](pr38-verification.md) | Review of PR #38 (also imported by the enterprise demo) |

Raw results for the tool-routing evals: [tool-routing-results.json](tool-routing-results.json),
[tool-live-results.json](tool-live-results.json).
