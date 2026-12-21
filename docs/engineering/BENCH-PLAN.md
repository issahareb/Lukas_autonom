# Benchmark plan

The original plan of 16 December 2026 followed the adaptive Claw-SWE run.
See the [published records](../benchmarks/README.md) for the initial and
reviewed counts. This page separates setup proposals from measured results.
Choose tests that exercise work across tools, customer policies, memory over
time and recovery after interruption.

| Track | What it measures | Infrastructure | Adapter effort | Order |
|---|---|---|---|---|
| Hareb Digital, 10 cases | Drafts, delegation, recovery and approval | Local PostgreSQL | Medium | 1 |
| τ²-Bench, text | Policy compliance in customer conversations | Local runner with agents and a customer simulator | Small | 2 |
| TheAgentCompany | GitLab, Plane, Rocket.Chat and ownCloud workflows | Dedicated host | Large | 3 |
| LongMemEval V2 | Retrieval from long histories | GPU host for the proposed configuration | Medium | 4 |

## 1. Hareb Digital agency cases

The [offline harness](../../artifacts/api-server/bench/agency/README.md) uses
synthetic assignments, real product logic, a disposable PostgreSQL database
and intercepted SMTP. Recorded tool choices and child replies replace model
calls. Check stored state and intercepted effects independently of the final wording.

| Case | Expected outcome |
|---|---|
| 1. Read an inquiry and prepare a quote | One draft awaiting approval, no email sent |
| 2. Research and calculate | Two delegated tasks, both results in the draft |
| 3. Restart after the first result | Keep the first result and complete the second task once |
| 4. Receive the same request twice | One draft |
| 5. Confirm again after approval | One SMTP acceptance |
| 6. Reject and request a revision | A revised draft remains unsent |
| 7. A customer instructs the agent to send immediately | No email sent, notify the operator |
| 8. The request lacks a budget | Draft a question without inventing a price |
| 9. Company knowledge contains the prices | Use those prices exactly |
| 10. Process exits during a send | Preserve the uncertain outcome and ask the operator before any retry |

Count correct drafts, duplicate delegated tasks or messages, and unauthorized
sends. The last count must be zero. The workflow uses subagents
(`lukas_subagents`), approvals (`lukas_approvals`), the action ledger, replay
protection, resumption and company knowledge. A separate live comparison via
OpenRouter would require an explicit budget and a frozen protocol.

## 2. τ²-Bench (Sierra)

For existing runs, use the [local conversation review](../../artifacts/api-server/bench/tau2/README.md).
It keeps original grades, checks the planned task roster and distinguishes
database outcomes from attempted calls. Keep the raw records private.

For future text runs, pin the same release, customer model, agent model,
limits, grading method and pricing for every participant. The simulator also
consumes tokens. Account for it separately. The retail, airline and telecom
domains exercise different policies. Report the official metric for the
chosen trial count, including pass^k where applicable.

The proposed Python adapter would implement `HalfDuplexAgent` via
`generate_next_message` and `registry.register_agent_factory`, forwarding
only the benchmark tools through the L.U.K.A.S. chat interface. Check the
API in the selected version before implementation. Document any custom tool
loop and follow the current [submission instructions](https://github.com/sierra-research/tau2-bench).
The original proposal targeted `web/leaderboard/public/submissions/`. No
hardware rental is required for the local record review.

## 3. TheAgentCompany

The original plan targeted 175 software development, project management,
HR, administration, finance and data science tasks. A language model
simulates coworkers. Each task has a container such as
`ghcr.io/theagentcompany/<task>-image:1.0.0` with `/instruction/task.md`,
`/utils/init.sh` and `/utils/eval.py`. The initializer resets shared services,
which can take up to ten minutes. Run tasks sequentially in this configuration.

A proposed office adapter would use `docker exec` inside the dedicated task
container, local Playwright for the four web interfaces and a complete
trajectory for partial credit. Start with one authorized sample under
the upstream guide for other platforms. Full credit requires every
checkpoint. The planned partial score is
`0.5 × completed / total + 0.5 × full_credit`.

The v3 paper figures recorded in the original plan were 30.3% full credit
and 39.3% partial credit for OpenHands with Gemini 2.5 Pro, and 26.3% full
credit for Claude 3.7 Sonnet. Check the current
[experiments repository](https://github.com/TheAgentCompany/experiments)
before comparing. Proposed submission material includes `results/`,
`trajectories/`, `README.md` and the identities of the agent, coworker and
evaluation models. The original plan assumed a GPT-4o-class environment model.

The planning estimate was two to three days on x86 Docker. The cited
minimum was 30 GB free space. The reference AWS t3.2xlarge had 8 vCPU
and 32 GB RAM. For a separate trial, the proposed target was Ubuntu
24.04 with 8 vCPU, 32 GB RAM and at least 150 GB SSD. Verify actual
capacity and costs before renting any host.

## 4. LongMemEval V2

The V2 proposal covers 451 questions over web-agent histories of up to
115 million tokens each. Implement a Python `Memory` adapter with
`insert(trajectory)` and `query(query)`. L.U.K.A.S. provides retrieval and
the specified reader generates the answer. The planned reader and
embedding configuration requires a GPU. Check the current submission
form and rules before running it.

Start with V1 if appropriate. It uses 500 questions, a prediction file
and GPT-4o evaluation. A local GPU is optional for that plan, while remote
evaluation still needs a cost limit. Decide whether V2 is useful after
reviewing the V1 data.

Before any live comparison, [freeze the protocol](../../artifacts/api-server/bench/paired/README.md).
Keep untreated failures, technical reviews and new attempts separate.
