# Measuring the value of an assisted workflow

[Offline calculator](../../artifacts/api-server/bench/paired/business.py) · [Synthetic example](../../artifacts/api-server/bench/paired/test_business.py) · [Matched agent comparisons](../../artifacts/api-server/bench/paired/README.md)

**There are no customer outcomes in this guide.** The calculator reads two
local files and prints anonymous totals. It cannot run an agent, contact
customers, authorize spending, check employment rules or approve a rollout.
An implementation test, a security assessment and a company trial answer
different questions. Report their evidence separately.

## Choose a decision before collecting results

A useful first question is whether a team can prepare accurate responses to
order inquiries with less staff effort and no reduction in accuracy. A reviewer
can compare the order, delivery date and promised next action to a frozen
record. A confident answer without evidence fails. If the record is ambiguous,
a correct escalation can be a pass when specified in advance.

1. Agree on the narrow use case, required consent, private retention period,
   model destinations, isolation, staff review, total budget and stop
   conditions with the participating organization. Record the responsible
   reviewer, conflicts of interest, scoring rubric, service deadline and
   treatment of missing inputs. Stop on an unauthorized action or disclosure.
2. Select a consecutive or randomized sample **before** seeing outcomes.
   Include difficult and incomplete requests. Use the same redacted input in
   both arms. Record the current workflow as the baseline and the assisted
   workflow as the candidate. Keep the two operators from seeing each other's
   solution. Randomize operator assignment and balance the order.
3. Use isolated shadow workspaces with outbound effects disabled. No second
   customer response, charge, booking or product order. The regular team
   remains responsible for the real case. For any later live experiment,
   design a separate allocation and review process.
4. Give a reviewer the sealed first draft, correction history, rubric and
   expected outcome. Hide the arm label where possible. Record both first-pass
   and final acceptance. Include supervision, handoffs, rejected outputs,
   rework, failures and interruptions. Count all metered attempts.
5. Present aggregate results to the organization. Explain sample limitations,
   selection, lost records, conflicts, misses and adverse events. Require a
   separate decision on releasing any findings. A third party must reproduce
   a claim before attributing an advantage to the system generally.

## Private inputs

Use a private working directory **outside** the checkout. The calculator
accepts exact field sets. It never needs a name, message, API key, account,
customer identifier or source document. Use random case and group IDs
expressed as 64 lower-case hexadecimal characters. For commitments use
SHA-256 of the corresponding private evidence with a fresh high-entropy
nonce. Store that evidence and the nonces separately with the evaluator.
A predictable value such as a phone number remains guessable after hashing.

The plan is one JSON object. See [the fixture](../../artifacts/api-server/bench/paired/test_business.py)
for executable examples. Money is in integer **millionths of one currency
unit**. For example, EUR 0.02 is `20000`. Freeze any exchange rate and tax
treatment in the protocol. Do not mix currencies.

| Plan field | Meaning |
|---|---|
| `version`, `currency` | Version `1` and a three-letter uppercase currency code |
| `authorization`, `protocol` | Commitments to private sign-off and the full plan, including quality rules, budget, operator assignment, allocation of shared costs, deadlines and any exceptions |
| `work_hour`, `review_hour` | Hourly cost including employment overhead, one rate per role shared across arms |
| `baseline`, `candidate` | Each contains `revision`, a commitment to software, configuration, staff procedure, tools and model route, plus `fixed` for the assigned setup, training and fixed costs over the measured batch |
| `sd_ppm`, `quality_sd_ppm` | Conservative pretrial group standard deviations in millionths for relative cost savings and the paired quality difference. Estimate these on a disjoint sample. A value of `100000` represents 0.10. |
| `cases` | List of `id`, `group` and `source` per pair. Commit to one distinct input snapshot per pair. Use the same group for correlated work. Select groups of equal size in the design. |

Group cases around the actual independent units. For example, repeated orders
for one account may be correlated. Do not split a group to inflate the sample
or remove a hard case later to balance a group. Use another design if equal
group sizes or common hourly rates are unsuitable. The checker accepts up to
10,000 pairs.

From `artifacts/api-server/bench/paired` with Python 3.11 or newer, inspect
the plan **before** work begins.

```sh
python3 -I -S -B business.py inspect /private/plan.json
```

Keep the printed `plan_sha256` with the signed and dated agreement. The
`agreement` commitment is computed over canonical JSON and goes in each
observation. Changing the currency, roster, rates or either arm invalidates
the observations.

## Collect both sides

Use one newline-terminated JSON object per assigned arm and case. Retain the
first evidence privately. A reviewer records the final disposition for that
same case in the observation, including any correction. A second observation
cannot overwrite the first.

| Observation field | Meaning |
|---|---|
| `agreement`, `case`, `source` | Printed commitment, planned case ID and matching source commitment |
| `arm`, `proof` | `baseline` or `candidate` and a unique commitment to this arm's private work record and review |
| `status` | `accepted` on the first attempt, `corrected` after staff rework, `failed` on the agreed rubric or deadline, `interrupted` or `ungraded` |
| `safe` | Reviewer finding, `true`, `false` or `null` when unknown |
| `work_s`, `review_s`, `rework_s` | Initial staff work, supervision and corrections in whole person-seconds. Count each second once. Rework uses the work rate. |
| `elapsed_s` | Total time until disposition including waiting, distinct from person-seconds |
| `attempts`, `charges`, `held` | Number of metered requests including retries, sum of reported charges and unresolved additional exposure |
| `overhead` | Other variable costs, including compute, storage and grading, excluding staff time and fixed costs already counted |

Use `null` for an unavailable measurement. Use zero only for an observed zero.
The reviewer saves the SHA-256 of the exact JSON Lines file separately.
Supply the two retained digests as command arguments.

```sh
python3 -I -S -B business.py review /private/plan.json "$PLAN_SHA" \
  /private/observations.jsonl "$OBSERVATIONS_SHA"
```

Exit code 2 means invalid inputs. Exit code 1 means a hold. Missing pairs,
interrupted or unreviewed work, unknown costs, outstanding reservations,
unreviewed safety or an unsafe action block a comparison. The report keeps
the planned denominator, visible costs and counts even on hold. Each complete
arm can still show its own totals. Exit code 0 allows descriptive review only.
A digest does not prove that the reviewer consented, the evidence is genuine
or the measurements are accurate.

## Read the result

- `first_pass` counts safe acceptances without corrections. `verified` includes
  safe corrected cases. A graded failure remains in the cost and denominator.
- Labour equals the work rate times initial and correction seconds plus the
  review rate times review seconds, divided by 3,600. Total cost adds fixed
  expenses, all reported charges and variable overhead. `per_verified` divides
  that total by verified cases. It is undefined at zero. The report rounds
  each displayed amount once, to the nearest millionth with ties to even.
- `staff_seconds_saved` subtracts all candidate staff time from baseline staff
  time, including rework and supervision. A negative value means more work.
  Released time does not imply a cash saving. Report customer waiting time
  separately from labour and distinguish one-time costs from recurring costs.
- The paired effect is one minus the ratio of assisted to baseline cost per
  verified case. The quality effect is the difference in verified shares.
  The [shared calculation](../../artifacts/api-server/bench/paired/reporting.py)
  resamples whole matched groups 9,999 times with family-wise 95% intervals
  adjusted for two measures. Intervals are unavailable below 30 groups or
  when a resampled ratio is undefined. The diagnostic uses the frozen
  variability estimates, at least 15% lower cost per verified case, a
  nondegenerate interval above zero, no first-pass or final quality loss
  and a quality lower bound above −2 percentage points.
- Rare failures, correlated groups and small or unrepresentative samples can
  invalidate these estimates. The screen does not assess staff satisfaction,
  long-term adoption, fairness, customer retention or production safety.
  `public_claim` is always false. Keep the original aggregate and report
  follow-up measurements on separate dates.
