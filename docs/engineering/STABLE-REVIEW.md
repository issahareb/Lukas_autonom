# Proposed 1.0 compatibility and release review

Status remains pre-1.0 until the owner publishes a stable version. This
proposal does not create a tag, configure branch protection or initiate CI.

## Supported contracts

List the public API routes, configuration names, exported data formats,
installer flags, storage migration paths and supported client versions in
the candidate release notes. Identify experimental interfaces explicitly.
Preserve existing saved field names across language changes.

- Patch releases fix defects without requiring operators to change a supported
  contract. Document any security-driven restriction and its recovery path.
- Minor releases add compatible behavior. New external actions, paid services
  and data sharing require deliberate operator configuration. Announce a
  deprecation with a replacement and a migration example before removal.
- Major releases may remove deprecated contracts. Document the last compatible
  version, migration prerequisites, backup, expected downtime and rollback.
  Rehearse restore before a destructive migration. Rolling back an image alone
  cannot undo a schema change or retract an external action.

## Candidate record

Copy this table into the private release record. Link the exact evidence and
record who made the decision. Empty rows remain open. Record a scoped exception
with owner, reason and follow-up date wherever evidence cannot be obtained.
Keep credentials, personal information and unredacted findings private.

| Evidence | Record | Reviewer decision |
|---|---|---|
| Source commit, lockfile, signed image digest and supported versions | | |
| Human review by a person other than the author, with exact commit | | |
| Combined checks, known failures and excluded environments | | |
| Clean install, upgrade from previous supported release, rollback | | |
| Held restore, independent comparison, remaining recovery risks | | |
| Outage notification, recovery delivery and monitor failure | | |
| Authorization, isolation, external assessment and remediation | | |
| English and German onboarding, approval, denial and emergency stop | | |
| Independent installations, observation period and unresolved incidents | | |
| Announced performance claims and reproducible evidence for each | | |

Classify evidence as synthetic, operator-observed or independently observed.
Record supported platforms separately. A benchmark score is relevant only
to the claim it tests. Unresolved data loss, unauthorized effects or broken
rollback require remediation and review before recommending a stable release.
No document or automated result grants permission to publish.

Use the [release procedure](RELEASING.md) once authorized. If the candidate
changes, identify invalidated evidence and repeat the affected review.
