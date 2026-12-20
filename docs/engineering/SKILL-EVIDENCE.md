# How to interpret skill evidence

A tool returning success only shows that the tool ran. Repeated traces can
suggest an unapproved draft. They never, on their own, count as successful
tasks or allow that draft to enter normal use. Imported instructions and
drafts still require an operator to start a trial or authorize use.

A trial has a fresh identifier. A positive rating contributes to automatic
promotion only if it is associated with that exact assistant message and
conversation, the most recent owner feedback is positive, the preceding task
is identifiable and exactly one revision was successfully read. Repeated
positive ratings for the same normalized task count once. Two such distinct
tasks can promote a trial. Two negative outcomes take priority and return a
trial to draft. Active skills with repeated failures are flagged for review.
An explicit operator decision remains possible.

For drafts distilled from local traces, the first five examples used by
the drafting prompt are identified with SHA-256 over bounded, normalized
task text. These examples cannot count towards a positive trial. They can
still reveal a failure. A legacy distilled draft with incomplete provenance
requires manual review for promotion. Existing active versions are unaffected.
Source metadata is private. A digest of a short task may be guessable.

This mechanism rejects exact repeats including case, whitespace and common
Unicode variants. A paraphrase may still pass. It cannot verify the training
data of an imported instruction or an external model. Owner approval is a
feedback signal, not proof of causal improvement. Test transfer separately
on new tasks, with criteria fixed before execution and a comparable baseline.

## Checks

From `artifacts/api-server` run `node scripts/check-skill-learning.mjs`.
From the repository root run `node artifacts/api-server/scripts/check-skill-learning-sql.mjs`
against a disposable PostgreSQL cluster via `ADMIN_DATABASE_URL`. This checks
an old revision, a reset trial, unrated and repeated traces, training examples,
incorrect conversation attribution, the most recent user request with a
one-answer window, new tasks, legacy provenance and the downgrade path.
No live provider key is needed.
