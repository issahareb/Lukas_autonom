# Linked business decisions • prospective comparison

## Fixed design

Run the 100 synthetic cases in portfolio.mjs once in their frozen order.
There are ten families of ten parameterised scenarios. They represent ten
workflow designs, not 100 unrelated business processes. The previous
12-question pilot and repetitions are reported separately. Use the same
Grok 4.7 Responses endpoint, low effort, no hosted tools, 1024 visible output
tokens, a 90-second deadline and a maximum of three serial calls per arm.
Rotate six order permutations across cases. No post hoc selection or regrading.

1. **Direct** uses a minimal API tool loop, reading the authorised case
   and then retrieving its linked policy from memory. It is explicitly told the
   steps. The model chooses arguments and performs the reasoning.
2. **L.U.K.A.S. linked workflow** uses a server-authorised, typed work order to
   perform those two reads before model inference. This new opt-in path uses
   runLukasTurn, with no external actions. It checks JSON types and provenance,
   permitting one further attempt only for an invalid contract. The check cannot
   see the correct answer. This is not a measurement of every L.U.K.A.S. chat.
3. **Prepared direct** is an attribution control. A host gives Grok the exact
   same preassembled input as the first L.U.K.A.S. inference. The initial API
   payloads must have identical SHA-256 digests. It returns the raw prediction.

All arms share the same case table, L.U.K.A.S. memory search backed by private
PostgreSQL, and a reference whose ID is held in trusted case metadata.
The database includes 100 current policies, 100 superseded versions and 600
decoys. Retrieval is by known reference. This does not test discovering
arbitrary relationships from free text. No external writes or real customers.

## Endpoints

Primary outcome is exact correct typed answer, exactly the two source IDs in
order and evidence that both sources were read. Invalid, absent, malformed
and duplicate-key answers fail. All arms use the same frozen grader.
Report answer accuracy separately, including errors in retrieval and
contract handling. A null answer must itself be correct. Inspect all failures.
The answer key was created manually and checked by a second, deterministic
calculation on rendered text. It is never in the prompt or repair signal.

Report all provider charges, including errors, per exact pass, median and
total wall time per arm, calls, tokens, cache and hypothetical uncached cost.
Compute matched wins and losses and give uncertainty for case and family
resampling. Use a five percentage point practical quality margin as an
exploratory diagnostic. No production guarantee or significance claim from a
single template study. Investigate every L.U.K.A.S. loss before recommending
rollout. Do not select by pass rate or hide the stronger of the two controls.

## Safety and spending

No concurrency. The USD 25 allowance includes all paid pilot repetitions.
Each serial request reserves the full USD 6 worst-case model context and
releases only the verified excess. At USD 4.65 recorded cumulative spend stop
issuing requests to preserve prepaid headroom. The second boundary is a
pre-request stop, not an account cap. No automatic top-up. A transport or
receipt failure stops the sequence for reconciliation. Report every partial
run and any open reservation. No retry of a billable failed task for its score.
A local fixture run checks both reads and all request paths before live use.
Only finished, verified runs are eligible for aggregate reporting.
