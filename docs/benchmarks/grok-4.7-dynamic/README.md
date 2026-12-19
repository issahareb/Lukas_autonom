# Grok 4.7 · Run 2 · Decisions with branching rules and updates

[Project README](../../../README.md) · 19 December 2026 · Self-reported experiment ·
[Run 1](../grok-4.7/README.md) · [Decision table](decisions.csv) · [Offline check](verify.py)

**How much does an agent add when a small program can already follow clear
links?** On 60 cases requiring a choice or a correction, L.U.K.A.S. cost
**4.4% less per correct decision** than simple prefetch. That difference is
uncertain. Compared with Grok choosing every read, the saving was **31.8%**.
Both passed 56 of 60. Across all 90 cases Grok passed two more than L.U.K.A.S.

## Results of the completed run

Each of 90 cases had three attempts, one per configuration. Only the
completed restart contributes to these tables. The 60 choice or update cases
are part of the full 90.

| Cases | Configuration | Passes | API calls | Total USD | USD per pass |
|---|---|---:|---:|---:|---:|
| Choice or update | Grok chooses reads | 56/60 | 269 | 0.621262 | 0.011094 |
| Choice or update | Simple prefetch | 54/60 | 135 | 0.427368 | 0.007914 |
| Choice or update | L.U.K.A.S. | 56/60 | 138 | 0.423722 | 0.007566 |
| All | Grok chooses reads | 82/90 | 355 | 0.853778 | 0.010412 |
| All | Simple prefetch | 81/90 | 174 | 0.635298 | 0.007843 |
| All | L.U.K.A.S. | 80/90 | 176 | 0.611984 | 0.007650 |

The primary comparison, set before the restart, was cost per pass against
**simple prefetch on the 60 choice or update cases**. The total fees for
those 60 cases differed by just USD 0.003646 between the two prefetch
methods. Two more passes contributed to the larger difference per pass.
Median elapsed time was 7.76 s for L.U.K.A.S., 7.71 s for simple prefetch
and 8.88 s for Grok selecting each read. L.U.K.A.S. and Grok each passed
two cases the other missed.

| Case type | Grok | Simple prefetch | L.U.K.A.S. | Saving vs Grok | Saving vs prefetch |
|---|---:|---:|---:|---:|---:|
| Linked rule | 26/30 | 27/30 | 24/30 | 12.3% | −1.9% |
| Choice of rule | 28/30 | 28/30 | 28/30 | 30.5% | 4.1% |
| Binding update | 28/30 | 26/30 | 28/30 | 32.9% | 5.1% |
| All | 82/90 | 81/90 | 80/90 | 26.5% | 2.5% |

The linked cases account for the overall gap to Grok. On all 90 cases the
pass rate fell by 2.22 percentage points, beyond our two-point warning
threshold. Four of the ten L.U.K.A.S. misses were read requests returned as
text. Two were unwarranted nulls. Four had wrong values, including three
that fit another plausible reading of a stock rule. We retained the original
key. The experiment establishes neither equal quality nor a general 28% saving.

## What varied?

[Run 1](../grok-4.7/README.md) used two known records and repeated each case.
Run 2 used ten in-house templates for synthetic German cases. A status
could determine the applicable rule, or a later document could override
a provisional value. These updates were scripted. The same read exposed
the same information to every configuration.

- **Grok chooses reads** (`native`). The model selected linked documents
  directly and could request several in parallel.
- **Simple prefetch** (`simple`). A small host followed every explicit
  single-target reference, including after a model choice. It presented JSON.
- **L.U.K.A.S.** (`lukas`). The [agent core](../../../artifacts/api-server/src/lib/lukas-brain.ts)
  ran with a private experimental planner and a reversible compact text
  format. Grok chose between alternatives. Both prefetch methods started
  with the same records. The comparison combines controller and format effects.

All used the Grok 4.7 Responses API with low reasoning effort and parallel
tools enabled. Limits per attempt were eight API calls, 24 document reads
and 180 seconds, with a limit of 1,024 visible output tokens per call. Each group of 30 included six cases missing a required
value. A pass required an exact typed result, including null where warranted,
and the exact set of required citations with evidence of versioned reads.
The evaluation used a separate key. The same team wrote the cases and grader.

## Why was there a restart?

The first attempt stopped during case 29. On the first 28 cases, each
configuration had passed 27. Of 208 reads by L.U.K.A.S., 84 returned
records already delivered. L.U.K.A.S. spent more reasoning tokens and cost
8.2% more per pass than Grok. For the restart, all three configurations marked
delivered records as read, suppressed duplicate fetches and removed the
read tool when no unread link remained. The model, case order and answer
key stayed fixed. These changes, sampling and cache hits can all affect costs.

The following pass counts are from the restart.

| Cases by previous exposure | Grok | Simple prefetch | L.U.K.A.S. |
|---|---:|---:|---:|
| First 28 cases | 26/28 | 26/28 | 26/28 |
| Interrupted case | 0/1 | 0/1 | 0/1 |
| Previously unsubmitted cases | 56/61 | 55/61 | 54/61 |
| Of those, choice of rule | 20/21 | 20/21 | 20/21 |
| Of those, update | 19/20 | 17/20 | 19/20 |

The 61 new cases shared the same templates. Among the 41 with a choice
or update, L.U.K.A.S. and Grok each passed 39 and simple prefetch passed 37.
The stopped attempt recorded
USD 0.888212 across 266 calls and lacked one final usage receipt. The
restart recorded **705 calls and USD 2.101060**. The earlier attempt is
diagnostic only and is outside the downloadable table.

## Uncertainty and verification

Cost per pass divides all recorded API fees, including misses, by passes.
Savings equal one minus the ratio of L.U.K.A.S. cost per pass to the control's.
The ranges below are descriptive 95% paired bootstrap intervals. The
script resamples cases or whole templates 10,000 times with seed 8227
and takes the 250th and 9,750th ordered values.

| Cases | Comparison | Saving | By case | By template |
|---|---|---:|---:|---:|
| 60 | Simple prefetch | 4.39% | −1.86% to 10.58% | −2.18% to 9.93% |
| 60 | Grok chooses reads | 31.80% | 26.10% to 37.37% | 25.47% to 37.82% |
| 90 | Simple prefetch | 2.47% | −5.98% to 9.88% | −2.96% to 7.41% |
| 90 | Grok chooses reads | 26.53% | 18.86% to 32.94% | 18.86% to 32.67% |

From the repository root with Python 3.11 or later, run

```sh
python3 -I -S -B docs/benchmarks/grok-4.7-dynamic/verify.py
```

The [CSV](decisions.csv) uses sequential case numbers and template codes A–J.
Rows preserve the order of the three configurations. Every block of six
cases contains all six orders. Cached tokens are part of input, reasoning
tokens part of output. Prices in USD per million tokens were 2 for new input,
0.50 for cached input and 6 for output. One USD equals 10 billion ticks.
Times in milliseconds include reads and API latency.

The [script](verify.py) checks the table hash, pairing, token charges and
reported arithmetic offline. The synthetic tasks, answer key, raw responses,
logs and experimental adapter remain private. Readers can recompute the
statistics from the reported grades. Independent grading and replication
remain open. The figures exclude hosting and say nothing about consumer
app prices or the provider's internal costs.
