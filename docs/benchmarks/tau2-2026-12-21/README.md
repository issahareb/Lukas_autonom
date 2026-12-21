# L.U.K.A.S. on τ²-Bench (Tau2-Bench) with Exgentic

**21 December 2026 · Two first-party runs · 278 scheduled tasks each · No official rank**

L.U.K.A.S. solved **242 of 278** tasks with DeepSeek V4.1 Flash playing the customer and **180 of 278** with GPT-4.1 playing the customer. The agent used DeepSeek V4.1 Flash in both runs. The customer and the agent's output allowance changed. These runs measure the two complete configurations. They cannot establish how much of the difference came from the agent, the customer or the token limit.

[556 case records](cases.csv) · [Summary](summary.json) · [Public comparison data](references.csv) · [Offline check](verify.py)

## What counted as a pass

Each case starts with a simulated customer and an environment. The agent can ask questions and use tools. Retail and Airline score the resulting database and required information. Telecom tests the simulated environment and, on some tasks, actions. The customer can influence the outcome by ending a conversation or operating a simulated device. The benchmark computes the reward.

We use all scheduled tasks as the denominator. A technical gap contributes no pass and keeps a blank score in the CSV. We also show the rate among graded cases.

| Customer | Domain | Passes | Graded | Scheduled | Passes / scheduled | Agent + customer USD |
|---|---|---:|---:|---:|---:|---:|
| GPT-4.1 | Retail | 71 | 114 | 114 | 62.28% | 1.5625 |
| GPT-4.1 | Airline | 32 | 50 | 50 | 64.00% | 0.7645 |
| GPT-4.1 | Telecom | 77 | 112 | 114 | 67.54% | 7.4045 |
| **GPT-4.1** | **All** | **180** | **276** | **278** | **64.75%** | **9.7315** |
| DeepSeek | Retail | 99 | 113 | 114 | 86.84% | 0.5840 |
| DeepSeek | Airline | 34 | 50 | 50 | 68.00% | 0.2879 |
| DeepSeek | Telecom | 109 | 114 | 114 | 95.61% | 1.0975 |
| **DeepSeek** | **All** | **242** | **277** | **278** | **87.05%** | **1.9694** |

Among graded cases the rates were 180/276 (65.22%) and 242/277 (87.36%). The incomplete sessions were Telecom indices 051 and 100 with GPT-4.1 and Retail index 019 with DeepSeek. The last agent response in each reached 16,000 output tokens. None received a replacement score. One additional Telecom session with GPT-4.1 reached the step limit and received a valid zero.

## What changed

Both runs returned grades on 275 common cases. Both passed 177 and failed 32. The DeepSeek-customer configuration gained 63 passes and lost 3. Gains and losses were 30 and 2 in Retail, 3 and 1 in Airline, and 30 and 0 in Telecom. The other three cases lack a paired grade.

- **Retail.** In 32 paired cases with the same 16,000-token agent limit, the GPT-4.1 configuration passed 19 and the DeepSeek configuration passed 29. In case 009 the GPT-4.1 customer gave permission, the agent asked again and the customer confirmed and stopped in the same turn. The exchange never reached the database. In the other conversation the agent executed the exchange before the customer stopped.
- **Conversation endings.** In those 32 pairs, nine GPT-4.1 failures and no DeepSeek failures had both a confirmation-like phrase and the stop marker in the final customer message. This is a text heuristic. It cannot determine whether permission was sufficient or whether the agent should have acted earlier.
- **Airline.** Database mismatches remained common. All 16 graded failures in the DeepSeek-customer run included one, and two of those also missed a communication check.
- **Telecom.** Environment checks failed in 34 GPT-4.1 sessions and five DeepSeek sessions. This domain requires cooperation from the customer. The difference does not isolate a change in agent ability.

Provider receipts split the GPT-4.1 run into USD 1.474641 for the agent and USD 8.256897 for the customer. The DeepSeek run used USD 1.569790 and USD 0.399594 respectively. **The customer accounted for the savings.** Agent spend rose slightly. Totals include incomplete sessions and exclude hosting. Currency units in the CSV are billionths of a US dollar.

## Comparison with Stampim on the full task counts

[Stampim's open submission](https://huggingface.co/datasets/open-agent-leaderboard/results/discussions/2) reports 90/114 Retail, 28/50 Airline and 90/114 Telecom. Its [submitted data](https://huggingface.co/datasets/open-agent-leaderboard/results/tree/1486c0e150a3e8edab27fae2ba3e1ca0f91cce1e) total **208/278 (74.82%)** and USD 2.2901 in reported agent and benchmark costs. L.U.K.A.S. with a DeepSeek customer recorded **34 more passes** and about **14% lower reported cost**. Prices, billing systems and execution dates may differ.

Both reports identify the same τ² version, Exgentic revision, domain sizes and one trial per case. Stampim reports one worker and `deepseek/deepseek-flash` for both roles. We used two workers and OpenRouter's Relace route for `deepseek/deepseek-v4.1-flash`. Our route configuration references the [September catalogue entry](https://openrouter.ai/deepseek/deepseek-v4.1-flash-20260910). The receipts do not provide a model fingerprint. [DeepSeek changed the version behind its Flash name](https://api-docs.deepseek.com/updates/). The exact Stampim snapshot, its output cap and case-level correspondence are unconfirmed. This is a comparison of reported systems under similar conditions, with no claim of a controlled architecture win.

## Where the scores would sit in Exgentic's three τ² columns

The [Open Agent Leaderboard](https://www.exgentic.ai/) covers additional benchmarks. The following **unofficial** comparison uses only Retail, Airline and Telecom. For each configuration we count passes over planned cases in each domain, then give each domain one third of the weight. This differs from pooling all cases and from the official multi-benchmark ranking.

| Configuration | Retail / 100 | Airline / 50 | Telecom / 100 | Mean of domain rates | Position vs 25 public rows |
|---|---:|---:|---:|---:|---:|
| L.U.K.A.S. with DeepSeek customer | 87 | 34 | 95 | **83.33%** | **1 of 26** |
| L.U.K.A.S. with GPT-4.1 customer | 61 | 32 | 68 | **64.33%** | **18 of 26** |
| OpenAI Solo with Claude Opus 4.5 | 85 | 37 | 84 | 81.00% | Public leader on this measure |
| SmolAgents Code with Gemini 3 Pro | 75 | 34 | 88 | 77.00% | Public reference |

Each L.U.K.A.S. row is inserted separately into the same 25-row reference table. Positions count strictly higher scores plus one. Stampim is outside that table because its submission was open and its per-case results were unavailable. Repeating the calculation with reported session counts gives 83.63% and 64.80% and leaves both positions unchanged. These are descriptive positions only. Customer models, agent models, interfaces and limits differ. One trial per case cannot establish a reliable lead.

We matched the 100 Retail, 50 Airline and 100 Telecom task IDs found in the [Exgentic trace release](https://huggingface.co/datasets/Exgentic/traces-v2/tree/57f41f452d50ccd31e0827dca702dde50bce2b92/data/train) for LiteLLM Tool Calling with DeepSeek V3.2 and GPT-4.1 as customer. The trace configuration and recorded task ID agreed on every selected case. This reference passed 82, 28 and 71 respectively. The other rows come from the [published aggregate data](https://huggingface.co/datasets/open-agent-leaderboard/results/tree/0e6034d9d4aad1dfa77480f6f62d007fe2f040e3). We have not established identical case membership or customer settings for every public row. The [summary](summary.json) lists all 25 comparison means. The reference data carry the [CDLA Permissive 2.0 terms](CDLA-Permissive-2.0.txt).

## Configuration and verification

- [L.U.K.A.S. base](https://github.com/issahareb/Lukas_autonom/commit/0846bb9a9b3ef5313f0082d73d87e7f4ecf48208), [Exgentic](https://github.com/Exgentic/exgentic/commit/ae8d10f7f1e29d2b08d8a5d41bafa16836004998) and [τ²-Bench v0.1.3](https://github.com/sierra-research/tau2-bench/commit/5ba9e3e56db57c5e4114bf7f901291f09b2c5619).
- A private adapter used the L.U.K.A.S. model loop, serial benchmark tools, order and price checks, and up to one additional model turn to review a proposed reply. This measures the integrated configuration. We ran one trial, up to 200 steps and 10 errors per task, with customer temperature zero. GPT-4.1 used Azure. The DeepSeek customer had reasoning disabled and the seed was kept locally.
- The GPT-4.1-customer run used a 16,000-token agent output cap throughout. In the second run it was 16,000 for the first 33 Retail attempts and 32,768 for the remaining 81 Retail, 50 Airline and 114 Telecom attempts. We did not retry index 019. A controlled comparison would fix both roles, model versions, limits and trial seeds before the first case.
- Case indices start at zero per domain. The ID digest uses SHA-256 over the UTF-8 benchmark ID. The Retail confirmation flag checks the last customer message for the stop marker and a case-insensitive match for “yes” as a word, “go ahead” or “I confirm”. Blank scores indicate missing grades. No conversation text, credentials, provider IDs or private traces are included.

Run `python3 -I -S -B verify.py` from this folder. It checks case coverage, paired records, costs, sample counts and positions against the summary. The check cannot reproduce the live conversations, validate a provider bill or independently certify the result. We welcome independent replication with the same simulator and output cap.
