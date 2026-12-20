# Answer evidence and knowledge boundaries

These controls apply to specific dispatch and retrieval paths. A valid
receipt can establish an action and its recorded fields. It cannot certify
an entire answer, an inference about a customer, or future delivery.

## Structured helper output

With `LUKAS_STRUCTURED_CHILD_RESULTS=true`, a compatible built-in reader can
request `receipt_facts.v1` in a supported Personal turn. Other helpers keep
the text path. Unknown schema requests fail explicitly. The helper receives
the task and selected fields of committed native receipts, including units.
Keep sensitive data out of the task. This path supplies no tools or account
credentials. The response has to select existing fields with the host's
per-call nonce. The host reconstructs the facts in source order.

The host stages each selection separately. It checks the source, turn,
deadline and intervening user input around the parent checkpoint. A changed
turn, failed checkpoint, unsupported unit, failed helper or stale reference
cannot publish a valid selection. The checkpoint stores an opaque marker.
A selection never confers approval. See [action evidence](ACTION-EVIDENCE.md).

## Correction and optional polish

The answer review keeps the highest-scoring candidate that passes mandatory
checks. A duplicate stops work. The Personal receipt check can request a
targeted correction without tools. Its default limit is one. An optional
second attempt requires `LUKAS_EXTRA_CORRECTION=true`, an account, progress
on the missing evidence, sufficient time and an available model budget.
The common client applies the [spending limits](BUDGET.md) to each attempt.
A correction cannot send a message or repeat an order. When verification
fails, the user sees an incomplete outcome. The optional voice polish can
remove repeated text or adjust formatting while retaining the checked
clauses. More extensive rewording is rejected. Structured review verdicts
require an unambiguous parse and a completed response.

## Compaction and recall

- Tool bodies may be shortened. Bounded English and German excerpts retain
  offsets for supported fields such as invoice IDs, corrected amounts, SKUs
  and time zones. Read the original in its authorized turn before acting.
  Excerpts can omit facts and remain untrusted. A lost authorization revokes
  linked stored results and tool images. Reacquire access before rereading.
- Text counts before and after compaction use UTF-16 code units. They exclude
  images, schemas and tool arguments. Compute token costs from usage records.
- Personal memory corrections lock the current row. A correction closes
  the prior validity window at the start of the replacement. Corrections
  inherit external origin. Final retrieval checks that supporting records
  remain present and eligible. Concurrent changes can remove a candidate.
  The application cannot retract data already sent to a provider.
- The portable knowledge import selects current entries. It skips marked
  withdrawals, replaced versions, detected secrets and exact local history
  matches. An older archive made before a physical deletion can still
  contain that fact. Inspect and protect archives separately. An explicit
  boolean true is required for public company entries. Procedure transfers
  create drafts without old release privileges. Locally distilled procedures
  need local examples to start another trial.
- Text imported from another assistant is tagged as external. A conservative
  credential filter runs before memory splitting, storage and recall. It
  cannot detect every secret. Remove confidential material before import.
  Isolated evaluations must use their own storage and the workspace isolation
  setting. Never point them at a personal installation.

## Local verification

From the repository root, run these with Node 24, installed dependencies and a
disposable PostgreSQL administrator URL on loopback in `ADMIN_DATABASE_URL`.
The provider responses in these checks are test doubles.

```sh
for check in child-results best-answer verdicts read-only-correction context-evidence
do
  node --import tsx "artifacts/api-server/bench/regression/$check.mjs" || exit 1
done
for check in child-channel memory-integrity skill-revisions archive-boundaries
do
  node "artifacts/api-server/bench/regression/$check.mjs" || exit 1
done
```

Run the [procedure trials](SKILL-EVIDENCE.md) and memory retrieval controls
separately. Report recall, rank, stale facts, abstention and partial matches
as distinct outcomes. These checks do not measure production answer quality.
