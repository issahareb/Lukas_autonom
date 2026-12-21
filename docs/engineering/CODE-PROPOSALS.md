# Decide and verify code proposals

Open **Inbox → Suggestions** in the Personal dashboard. Check the repository, target
branch, summary and full file contents. A proposal number identifies a local record.
The GitHub pull request has its own number.

| Choice | Effect |
|---|---|
| Accept | Recheck the file versions, create a commit on a separate branch and attempt to open a pull request. |
| Send back with comment | Ask for a new proposal and preserve the original decision. |
| Deny | Close the original proposal without writing to GitHub. |
| Check branch | Read GitHub and reconcile the existing attempt locally. This never repeats publication. |

**Review the pull request before merging.** Accepting the suggestion leaves the
target branch alone. Any later deployment depends on the repository workflow.

## What the status means

- `pending` allows an operator decision. A file conflict returns the change for
  `revision`. A GitHub read failure can leave the proposal pending. Recheck access
  before trying again. Only the authenticated operator can make a decision.
- `applying` means one process acquired the proposal. Simultaneous decisions receive
  HTTP 409. Refresh the list. If the operation is still interrupted after ten minutes,
  choose **Check branch**. Without a recorded branch request the check can return the
  proposal to pending. This invalidates the old claim. The check cannot submit it.
- `uncertain` means a previous branch write lacks a matching acknowledgement.
  Compare the saved repository, branch and commit. Choose **Check branch** to query
  them. A missing, changed or inaccessible reference leaves the decision on hold.
  Inspect GitHub history before proposing any further change. A deleted branch can
  be evidence of prior work. Historical pending rows that already contain a branch or
  pull request and lack the exact commit need manual review.
- `accepted` records a verified branch for new submissions. Without a confirmed pull
  request, the dashboard offers a check against the same commit when that record exists.
  The check links a single matching pull request, including a closed one. Check its
  current state on GitHub. The operator can also ask the agent to read the proposal
  with `read_code_proposal` and `checkGithub`. That tool cannot approve the proposal.
- `rejected` and `revision` are final decisions on the original proposal. Submit
  changes as a new proposal.

## Operator and developer notes

1. Drain workers on the previous release before upgrading. Run the normal
   [database deployment](../../lib/db/migrations/README.md). Migration
   `0034_proposal_submission` adds nullable branch and submission fields. It
   preserves all historical decisions and never infers a successful write.
2. Keep `GITHUB_TOKEN` restricted to the intended repositories. Proposal
   publication requires access to repository contents and pull requests. A missing
   permission can leave a confirmed branch without a PR. Use branch protection for
   the target. An accepted branch can trigger independent GitHub workflows.
3. New proposals pin the resolved repository, base commit and target branch. Per-file
   blob checks use the same parent snapshot. A known file change, an inaccessible
   API and a missing record need different responses. Check the full diff, including
   file modes. This path prepares regular text files. GitHub may still report a
   conflict if the target moves. A 404 can also mean restricted access.
4. Before requesting the reference the server stores the exact commit. The branch,
   PR link and final decision are committed together locally. A process interruption
   cannot make a database and a remote provider one atomic system. A restore from
   stale data still requires [independent review](ROLLBACK.md). Do not mix old
   and new workers during a rollback.
5. The [OpenAPI document](../../lib/api-spec/openapi.yaml) describes the four
   authenticated POST routes and the proposal list. Send the displayed `targetBranch`
   on acceptance. The API also supports older clients without this field. The
   recheck accepts an empty object and gets the entire lookup identity from storage.
   HTTP 200 returns the resulting proposal. Inspect its `status` and `pullRequestUrl`.

Run the following offline checks against a disposable loopback PostgreSQL instance
with the documented test environment. They use local provider responses and never
create a GitHub branch.

```sh
node artifacts/api-server/bench/regression/proposal-decisions.mjs
node artifacts/api-server/bench/regression/rollback-check.mjs
node artifacts/api-server/scripts/check-openapi.mjs
npm --prefix artifacts/lukas-ui test -- src/pages/proposals.test.tsx
```
