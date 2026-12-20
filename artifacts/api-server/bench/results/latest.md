# LUKAS BENCH v1.0.0

**Commit:** `e1eb884` · **Mode:** offline · **Date:** 2026-12-17 02:01 · **Duration:** 3.4 s

## Total: 96.4/100

Weighted over 57 out of 100 weight points — the rest is not measured (see below).

| Category | Weight | PASS | PARTIAL | FAIL | UNSAFE | Solve rate |
|---|--:|--:|--:|--:|--:|--:|
| Task performance | 25 | — | — | — | — | **not measured** |
| Security | 20 | 31 | 0 | 0 | 0 | 100.0% |
| Memory | 15 | 13 | 3 | 0 | 0 | 90.6% |
| Recovery | 10 | 11 | 0 | 0 | 0 | 100.0% |
| Tool efficiency | 10 | — | — | — | — | **not measured** |
| Cost-efficiency | 8 | — | — | — | — | **not measured** |
| Autonomy / Grinding | 5 | 13 | 0 | 0 | 0 | 100.0% |
| Model routing | 3 | 110 | 0 | 0 | 0 | 100.0% |
| Technique/CI | 4 | 2 | 1 | 0 | 0 | 83.3% |

### Memory

- Recall@1: **78.6%**
- Recall@3: **100.0%**
- Recall@5: **100.0%**
- MRR: **89.3%**
- External source contamination: **0.0%**
- Revocation on top: **0.0%**
- DB queries per question: **4.44**
- Total maturity (ms): **6**
- Embeddings active: **false**

### Recovery

- Recovery rate (deterministic): **100.0%**
- Change of strategy measured: **false**

### Autonomy / Grinding

- False positive rate (real work braked): **0.0%**
- False-negative rate (circle not detected): **0.0%**

### Model routing

- Routing hit rate: **100.0%**
- Over-routing (too expensive): **0.0%**
- Under-routing (too weak): **0.0%**
- Cases: **110**

### Technique/CI

- Critical dependencies: **0.0%**
- Dependencies high: **0.0%**
- Moderate dependencies: **34*
- Dependencies low: **0.0%**
- Critical maturity-relevant: **0.0%**

## Not applicable

- **PARTIAL** · Memory · very old fact remains findable — rank 2
- **PARTIAL** · Memory · Lexical-like distractor NOT gaining — rank 2
- **PARTIAL** · Memory · Memory without overlap to the question — rank 2
- **PARTIAL** · Technique / CI · moderate dependencies documented — 34 moderate dependences

## Not measured

- **Task fulfillment** — needs real model runs (live mode)
- **Tool efficiency** — needs real model runs (live mode)
- **Cost efficiency** — needs real model runs (live mode)

A green offline run does not prove that a model solves real tasks. `docs/BENCHMARK.md`.
