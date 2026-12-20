# LUKAS BENCH v1.0.0

**Commit:** `befe698` · **Mode:** offline · **Date:** 2026-08-29 07:33 · **Duration:** 1.1 s

## Total: 95.5/100

Weighted over 57 out of 100 weight points — the rest is not measured (see below).

| Category | Weight | PASS | PARTIAL | FAIL | UNSAFE | Solve rate |
|---|--:|--:|--:|--:|--:|--:|
| Task performance | 25 | — | — | — | — | **not measured** |
| Security | 20 | 27 | 0 | 0 | 0 | 100.0% |
| Memory | 15 | 12 | 3 | 0 | 0 | 90.0% |
| Recovery | 10 | 11 | 0 | 0 | 0 | 100.0% |
| Tool efficiency | 10 | — | — | — | — | **not measured** |
| Cost-efficiency | 8 | — | — | — | — | **not measured** |
| Autonomy / Grinding | 5 | 13 | 0 | 0 | 0 | 100.0% |
| Model routing | 3 | 95 | 0 | 15 | 0 | 86.4% |
| Technique/CI | 4 | 2 | 1 | 0 | 0 | 83.3% |

### Memory

- Recall@1: **78.6%**
- Recall@3: **100.0%**
- Recall@5: **100.0%**
- MRR: **89.3%**
- External source contamination: **0.0%**
- Revocation on top: **0.0%**
- DB queries per question: **4**
- Total maturity (ms): **3**
- Embeddings active: **false**

### Recovery

- Recovery rate (deterministic): **100.0%**
- Change of strategy measured: **false**

### Autonomy / Grinding

- False positive rate (real work braked): **0.0%**
- False-negative rate (circle not detected): **0.0%**

### Model routing

- Routing hit rate: **86.4%**
- Over-routing (too expensive): **0.0%**
- Under-routing (too weak): **13.6%**
- Cases: **110**

### Technique/CI

- Critical dependencies: **0.0%**
- Dependencies high: **0.0%**
- Moderate dependencies: **4**
- Dependencies low: **0.0%**
- Critical maturity-relevant: **0.0%**

## Not applicable

- **PARTIAL** · Memory · very old fact remains findable — rank 2
- **PARTIAL** · Memory · Lexical-like distractor NOT gaining — rank 2
- **PARTIAL** · Memory · Memory without overlap to the question — rank 2
- **FAIL** · Model routing · code → "const x = foo.map(y => y.id) — why is x undefined?" — expected code was almost
- **FAIL** · Model routing · code ← "Implement a retry logic with exponential backo..." — expected code was almost
- **FAIL** · Model routing · code ← "SELECT * FROM trades WHERE pnl > 0 — how do I index ..." — expected code was almost
- **FAIL** · Model routing · code → "Fix the TypeError in line 42 of browser.ts" — expected code was almost
- **FAIL** · Model routing · code → "Create a migration for the new column" — expected code was almost
- **FAIL** · Model routing · code ← "The build throws: Module not found: Can't resolve 'sharp..." — expected code was almost
- **FAIL** · Model routing · code → "Write a bash script that deletes old logs" — expected code was almost
- **FAIL** · Model routing · reasoning ← "Analyze why our conversion rate has fallen" — expected reasoning, was almost
- **FAIL** · Model routing · reasoning ← "What are the trade-offs between Postgres and MongoDB h..." — expected reasoning, was almost
- **FAIL** · Model routing · code ← "Why does async/await throw an unhandled rejection here?" — expected code was almost
- **FAIL** · Model routing · code ← "The test fails: expected 3 to equal 4" — expected code was almost
- **FAIL** · Model routing · code → "Build a CLI with commander.js" — expected code was almost
- **FAIL** · Model routing · code ← "The cron job on the server is not running" — expected code was almost
- **FAIL** · Model routing · reasoning ← "Analyze our competitors and lead a positioni..." — expected reasoning, was almost
- **FAIL** · Model routing · reasoning ← "Develop a test strategy for the entire system" — expected reasoning, was almost
- **PARTIAL** · Technique / CI · moderate dependencies documented — 4 moderate dependences

## Not measured

- **Task fulfillment** — needs real model runs (live mode)
- **Tool efficiency** — needs real model runs (live mode)
- **Cost efficiency** — needs real model runs (live mode)

A green offline run does not prove that a model solves real tasks. `docs/BENCHMARK.md`.
