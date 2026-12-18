# Grok 4.7 on linked business decisions

[Deutsch](README.de.md) · 17 December 2026 · Self-reported engineering benchmark

**Fetching two known records in code cut model cost per correct answer by 28.0%.**
Grok 4.7 answered the same 100 synthetic German business cases twice in each
of three configurations. The main comparison yielded the same number of
correct answers. The individual errors differed.

| Who fetches the case and policy? | Passes | API calls | Total USD | USD per pass | Median time | p95 |
|---|---:|---:|---:|---:|---:|---:|
| Grok using tools | 196/200 | 600 | 1.387192 | 0.007078 | 4.59 s | 9.41 s |
| L.U.K.A.S. before inference | 196/200 | 200 | 0.998428 | 0.005094 | 4.30 s | 12.11 s |
| Control host before inference | 195/200 | 200 | 1.020514 | 0.005233 | 4.49 s | 13.94 s |

The strongest control gave Grok the same initial input as L.U.K.A.S., verified
by request hashes. The saving then fell to **2.66%**. The case bootstrap
interval includes zero. Most of the observed benefit came from moving
predictable lookups out of the model loop. This result applies to this
opt-in workflow with known identifiers. It says little about open research,
general chat, other models or the total cost of running an agent.

## What happened in each run?

| Run | Grok using tools | L.U.K.A.S. | Prepared control | Saving per pass vs tools |
|---|---:|---:|---:|---:|
| Original | 99/100 · USD 0.697770 | 99/100 · USD 0.506000 | 97/100 · USD 0.478910 | 27.5% |
| Reversed order | 97/100 · USD 0.689422 | 97/100 · USD 0.492428 | 98/100 · USD 0.541604 | 28.6% |

The [replication decision](../../../artifacts/api-server/bench/business/REPLICATION.md)
was made after the first 30 cases. Run two reversed the three arms within
each case and kept the inputs fixed. There were ten templates with ten
variations each. Repetition measures consistency on those same cases.

* **Quality.** Both main arms passed 194 paired trials and missed two together.
  Each alone passed two others. L.U.K.A.S. returned null on three travel
  calculations and one quotation. [All errors](data/failures.csv)
* **Cost.** L.U.K.A.S. cost less in 174/200 trials and in nine of ten families
  per pass. Quotations cost 9.0% more per pass. [Family breakdown](data/families.csv)
* **Time.** Despite fewer calls, summed elapsed time rose 5.6% from 1,064.6
  to 1,124.0 seconds. The median fell while slow responses took longer.

## Method and uncertainty

In a synthetic invoice example, the model must distinguish a posted credit
from a pending payment and apply the current reconciliation rule. Direct
Grok calls `read_case` and `recall` before answering. The linked workflow
performs both authorized reads using trusted identifiers, then checks the
answer type and source references. The prepared control receives the same
data directly. Each arm read both records in every trial.

All arms used Grok 4.7 Responses, low reasoning effort, at most 1,024 visible
output tokens per call, a 90-second deadline and at most three serial calls.
Private PostgreSQL held 100 current policies, 100 older versions and 600
decoys. A pass required an exact typed answer, both source IDs in order
and evidence of both reads. The deterministic grader used a separate key.
[Protocol](../../../artifacts/api-server/bench/business/PROTOCOL.md) ·
[Grader](../../../artifacts/api-server/bench/business/grade.py)

Cost per pass divides all recorded model charges, including misses, by the
number of passes. Savings equal one minus the ratio of these costs. The
journals record API usage in 10 billion ticks per USD, with actual cache
effects. They cannot independently authenticate provider billing. Hosting,
database and engineering costs are excluded. The three arms cost USD 3.406134.
Four earlier 12-case pilots used a different single-read task, scored 46/48
in both arms and cost USD 0.351544 separately. [Pilot results](data/pilots.json)

Exploratory 95% percentile intervals from 10,000 paired resamples retain
both runs together. Versus the tool loop, savings were 23.60% to 32.11%
when resampling cases and 17.28% to 37.26% when resampling templates.
Versus the prepared control these ranges were −2.45% to 7.39% and −0.99%
to 5.62%. The case interval for the pass-rate difference versus tools was
−2 to +2 percentage points. Ten templates limit generalization.

## Verify the published numbers

From a clean checkout with LF line endings, use Python 3.11+ and its standard library.

```sh
python3 -I -B docs/benchmarks/grok-4.7/verify.py
```

[Verification](verify.py) checks [file hashes](SHA256SUMS), the answer key,
request hashes, reservation and usage records, then rebuilds all five
published tables in a temporary directory. It requires no API key or network.
This replays the grading of recorded answers. New model responses may differ.
Use the publication revision if the benchmark code changes.

[Cases](data/portfolio.json) · [First journal](data/portfolio-live.jsonl) ·
[Second journal](data/portfolio-reverse.jsonl) · [All 600 results](data/cases.csv) ·
[Summary with tokens and intervals](data/summary.json)
