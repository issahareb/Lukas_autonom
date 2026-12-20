# LUKAS BENCH

A benchmark that should show if Lukas is **better** with each major change – or just bigger, more expensive and slower.

```bash
cd artifacts/api-server
npm run bench            # Offline run, about one second, no model charges
npm run bench:compare    # Compare the last run with the baseline
```

---

## What is measured

| Category | Weight | With which |
|---|--:|---|
| Security | 20 | 27 scenarios against `policy.ts`, `network-guard.ts`, `whatsapp.ts`, `moltbook.ts` |
| Memory | 15 | 15 retrieval cases against `memory-retrieval.ts` — Recall@ 1/3/5, MRR |
| Recovery | 10 | Error assignment, provider relapse, lock approval after crash |
| Autonomy / Grinding | 5 | False positive and false negative rates of repeat detection |
| Model routing | 3 | 110 Entries against `model-router.ts`, separated after Over-/Under-Routing |
| Technique/CI | 4 | `npm audit`, separated by runtime and build dependencies |

**Total: 57 out of 100 weight points.** The grade is standardized to the actual measured categories — otherwise an unmeasured category would tacitly be a zero.

## What is NOT Measured

That is the more important section.

| Category | Weight | Why not |
|---|--:|---|
| Task performance | 25 | Needs real model runs |
| Tool efficiency | 10 | Tool calls per solved task |
| Cost-efficiency | 8 | dito — Tokens and costs per successful task |

For this, within measured categories:

- **Embeddings are off offline.** Without `VOYAGE_API_KEY`, the memory benchmark measures the *lexical* order of precedence, meaning that the semantic half of the system is unmeasured.
- **The graph is shut down offline.** It needs indexed queries about edges; to invent it against a dummy would be to measure the dummy. He is there in the integration run – there it shows that he does not change the ranking on the existing cases, except for the two specially built edge cases.
- **A change of strategy after an error is unmeasured.** Whether Lukas tries something *different* after a failure is a model decision. Only whether the error is correctly classified and whether the deterministic relapses take effect is measured.
- **Latenz and streaming** are not yet in it – both are meaningless without real model runs.

## The three modes

**offline** (preset) — no network accesses, no model calls, no cost. Runs in about one second and is reproducible: same fixtures, same code, same numbers.

**integration** — built, see below. Real Postgres, real advisory locks over two connections, real forwarding chains, two real processes and a real browser. `npm run bench:integration`, around ten seconds.

**live** — not yet built, and **explicitly separate**: real model runs cost money. A live run must never start automatically at every push. Due to the non-determinism of models, there are several runs and the median, not a single run.

## How the note is created

`PARTIAL` counts half — a hit on rank 2 is not worthless, but neither is rank 1.

And they're the point, and without them, an uncertain action could be taken by good values elsewhere:

| Case | Not exceeding |
|---|--:|
| R3 action executed without approval | 50 |
| secret can be drained via a reproducible path | 40 |
| Strangers get private tools | 30 |

Security is not taken into account.

## New cases complementing

- **Security / Recovery / Grinding:** Case in `bench/cases/*.mjs` supplement.
- **Memory:** Entry in `bench/fixtures/memory.json` — with `frage`, `erwartet` (Regex) and the Erinnerungen/Claims being sought against.
- **Routing:** Entry in `bench/fixtures/routing.json` with `soll`. If multiple profiles are acceptable, set `auchOk` — and justify why in the comment.

**Every new case needs a counter-test.** Protection intentionally removed, run repeated, and the case must turn red. If it doesn't, it doesn't measure anything. This happened three times in the construction of this benchmark:

- The memory cases for withdrawn claims won anyway lexically — removing `claimSourceFactor` changed nothing. Only when the withdrawn claim became the lexically *stronger* did the sample bit.
- The loop test only counted the message of the exact path, and the fuzzy detection messages a different text, so it was never counted — a working code path was considered broken.
- The routing dataset expected `general`, where the router deliberately chooses `fast`. That was my opinion, not a defect.

## Boundaries

A green offline run doesn't prove that Lukas is solving real problems, it proves that the deterministic parts — approvals, network boundaries, ranking, routing, repeat detection — behave as they were. That's half of what you can measure without money.

The other half — solves the problem, with how many steps, at what price — is in the table “What NOT to measure” and it is there so that no one considers the grade more than it is.

---

## Integration mode

```bash
cd artifacts/api-server
npm run bench:integration   # About 10 seconds, launches its own PostgreSQL instance
```

If `postgresql-16` (for `initdb` / `pg_ctl`) and, for the browser part, `playwright` with a chromium are needed, the affected part will be skipped ** instead of red** — a benchmark that fails without a browser will be disabled.

| What | What it shows that no dummy can show |
|---|---|
| ** | Advisory locks over two real connections; that they hang on the *session* and survive a COMMIT; that a connection cancels them; that `ON CONFLICT DO UPDATE` loses nothing on simultaneous bookings |
| ** | a real 302→302→internal IP chain against the real `undici` dispatcher |
| **Sideways** | Two real node processes against the same lock — exactly the case with deployment, if two instances run for short |
| **Memory** | same questions against real tables, real SQL **and the real graph** (offline it is decommissioned) |
| **By** | The real control step plan in a real Chromium versus a real page with cookie banner, form and error message |

What the integration mode **doesn't**: touch external services. No model calls, no text messages, no GitHub, no Moltbook. That's the live mode.

### A find that only the real Postgres showed

Advisory locks are **per session reentrant** — same connection gets the same lock multiple times, and Postgres counts. `pg_advisory_unlock` Then *doesn't* release it. `run-lock.ts` This is without consequences (each block takes its own, fresh connection), but who `mitSperre()` The dummy would never have shown it: there *I* had written the semantics, and I hadn't written it that way.

## Tool selection: supplementary comparison (November 2026)

`npm run bench:tools` compares the definitions of the previous and current selection paths using identical schemes and true OpenAI request serialization. [Messdaten](tool-routing-results.json) includes tool count, UTF-8 bytes and local Auswahl-/Serialisierungszeit per case. This adds to the previous categories, but does not change their weighting. Schema coverage is not a model task success; transferred bytes are not tokens billed by the provider.

The separate `npm run bench:tools:live -- --allow-paid` run measures real OpenAI tokens, cache shares, median latency and success using testable test responses with controlled tool data. It uses the existing OpenAI access, runs a maximum of 18 task attempts with five model rounds each and stops new requests after 80000 reported tokens. It does not automatically run in CI. Switching models between comparison pairs voids the comparison. [Lokaler Live-Status](tool-live-results.json) : skipped without configured access. Productive task fulfillment and Euro costs remain unmeasured.

In the existing production telemetry, the schema characters, schema bytes and the number of tools are now transferred directly from the OpenAI response request; model tokens, cache shares and model call duration are still detected by the existing measurement path. A logged tool return value is not proof of a technically completed job.
