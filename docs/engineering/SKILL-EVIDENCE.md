# Releasing and reverting skills

The operator starts a trial from **Skills** after reviewing the instructions.
Procedures have separate versions even when several drafts arrive together.
Only one version per name can replace an active guide in a transaction.

## Procedures learned from local work

1. Repeated traces can suggest a draft. The first five prompt examples are
   fingerprinted using SHA-256 over bounded, normalized task text. At least
   three distinct examples and their local message references are required.
2. Start a trial on a reviewed draft. Its ordered steps must name supported
   read tools, agree with the recorded tool set and pass warning and secret
   filters. The server blocks direct approval of distilled drafts. A missing
   history, a warning or a write step requires a new or revised procedure.
3. Keep working normally. The trial stays out of prompts and skill reads.
   The stable version remains available. A shadow check replays the expected
   step order against rated traces. It sends no requests, invokes no tools
   and receives no live credentials. Draft creation itself can use a model
   and is subject to [spending controls](BUDGET.md).
4. Review the counts in Skills. The trial checks the latest feedback tied to
   the same assistant message and conversation. Both the user request and
   the reply must follow trial start. The check excludes source examples,
   unrelated tool sets, unrated tasks and repeated normalized task text.
   Each distinct task earns at most one positive. A failed step, a mismatched
   order or negative feedback on a matching trace blocks promotion. Two
   failures return the draft to review.
5. Two distinct compatible successes with no failures can activate a version
   if its content and predecessor still match the approved trial. The local
   release record stores their IDs and the predecessor digest. Live feedback
   then tracks actual usage. Existing active versions without release
   metadata remain available. A legacy draft missing training provenance
   needs to be learned again.

This tests compatibility with observed work. It does not show that changing
the prose will improve the next task. A paraphrase may count as a new task.
Review the instructions, destinations and desired outcomes before starting.
Treat task fingerprints as private because short inputs can be guessable.
The observation window is the most recent 1,500 replies with tool traces
from the past 30 days. Evidence outside this window can expire.

## Operator-authored and imported instructions

Manual and imported SKILL.md drafts still support explicit approval or a
visible trial. In a visible trial a positive counts only after exactly one
revision has been read successfully. Two distinct positively rated tasks
can promote that trial. Two negative outcomes take precedence. A reset
creates a fresh trial ID. The operator must evaluate imported instructions
and their provenance. The reviewer cannot inspect external training data.

## Revert a release

Use **Restore previous version** on an active revision with a stored
predecessor. The API accepts `{"status":"archiviert","restorePrevious":true}`
at `POST /api/lukas/skills/{id}/status`. The archive and reactivation are
atomic. A changed, missing or already restored version produces HTTP 409.
Reload the list and review what changed. A release without a predecessor
can be archived to stop use. Subsequent prompts reload the current list
from PostgreSQL. Already issued requests cannot be recalled.

## Checks

From the repository root with `ADMIN_DATABASE_URL` on a disposable loopback
PostgreSQL cluster, run the following. They use synthetic inputs.

```sh
node artifacts/api-server/scripts/check-skill-learning-sql.mjs
node artifacts/api-server/bench/regression/skill-revisions.mjs
node artifacts/api-server/bench/regression/archive-boundaries.mjs
```

See [answer evidence and knowledge boundaries](VERIFIED-ANSWERS.md) for
limits on portable archive imports, correction and recall.
