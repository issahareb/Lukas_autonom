# Rehearse a rollback with open work

A previous server may interpret a newer worker's reservation as an abandoned
operation. Starting both can turn a valid receipt into an uncertain outcome.
Keep the active release responsible for its own work while it drains.
Do not start old workers, retry a write or resolve a hold based on age alone.

## Before changing a service

1. Record the deployment ID, source commit, image digest, dependency lock,
   database identity, enabled channels and rollback target. Preserve the
   current image and an independently stored, verified backup. Keep customer
   payloads, identifiers, connection strings and credentials out of the report.
2. Pause new jobs, schedules and approvals. Drain existing work with the
   current version. Stop every writer and make the source unavailable to
   the proposed older version. Keep outbound delivery closed during review.
3. Make an isolated copy using a trusted database administrator. Use a
   disposable PostgreSQL instance on loopback with an `offline_` name and
   16–64 lowercase hex characters. Keep [recovery copies](OFFLINE-RECOVERY.md)
   under their original hold. Do not remove a hold to obtain a passing result.
4. Use complete trusted checkouts of both releases. Run the following from the
   **current** checkout, with `ROLLBACK_DATABASE_URL` supplied privately for
   the copy. Use an account with read access to all application rows. The
   connection must have no URL options. The command uses a single read-only
   snapshot, reads fixed source paths and never executes the proposed checkout.

```sh
# Use the product installed in the copy.
node lib/db/rollback-check.mjs personal /path/to/previous-checkout
node lib/db/rollback-check.mjs enterprise /path/to/previous-checkout
```

Choose one command. If both products share a database the check examines
both ledgers. A missing requested product, incomplete inspection, missing
or different applicable source, or different Personal migration history
requires review. The report lists counts and source paths only.

## Interpret the result

- **HOLD** (exit 2) includes reserved, uncertain or proposed actions, open
  permissions, incomplete deliveries, pending order attempts, open usage
  jobs, unresolved code publications, outstanding delegation holds, interrupted workflows and running
  Enterprise requests. A missing input also results in a hold. Check provider
  records against [action evidence](ACTION-EVIDENCE.md) before approving
  any corrective work. Do not clear rows or edit the migration history.
  A changed execution contract needs its own compatibility review. A
  forward fix can be safer than reverting an action or schema change.
- **REHEARSAL_ONLY** (exit 0) means this limited inspection found no blockers.
  The checksum covers selected source files and the dependency lock. It
  cannot establish binary integrity, the state of external providers or
  complete compatibility. Test the previous build in the isolated copy
  with external delivery blocked. Compare permissions, activity, artifact
  counts, database changes and receipts before and after the rehearsal.

This is an operator check. It cannot intercept a hosting provider's rollback
button or fence processes on another host. Confirm that no work arrived
after the snapshot, check provider reservations and application settings,
and repeat the inspection on a fresh copy if anything changed. Release
traffic only after an operator has verified a safe transition. Keep the
other release fenced while validating the change.

## Reproduce the local checks

Use a disposable local `ADMIN_DATABASE_URL` for the PostgreSQL admin database.
These programs use synthetic work and no live model or merchant.

```sh
node artifacts/api-server/bench/regression/rollback-check.mjs
node artifacts/api-server/bench/regression/live-actions.mjs
node artifacts/api-server/bench/regression/crash-matrix.mjs --smoke
```

The first test compares the original rows and their PostgreSQL revisions
before and after inspection. It includes a different target, an incomplete
schema, a held restore, a changed migration hash, and simultaneous Personal
and Enterprise records. The other tests cover overlapping workers and
interrupted dispatch. They do not execute arbitrary historical binaries.
