# Security review for operators

**17 December 2026 · local integration candidate · maintainer self-assessment**

This is a review of the proposed code and local checks. An independent
assessment of a specific deployment is still required. An installed package
inventory does not establish that a package is safe. ISO 27001 certification,
SOC 2 attestation and formal penetration testing have separate scopes.

## What must remain protected

A tenant administrator controls identities, model destinations and the
spending account. A signed-in owner can approve a particular action.
Users, model completions, websites, mail, indexed documents, uploaded images
and external tool responses can all supply untrusted text. A helper can also
be influenced by what it reads. None of these sources should grant authority.
The operator is responsible for host isolation, secrets, backups and network
policy. Separate installations must have separate credentials and data.

The highest-impact failures are sending an unwanted message, acting as the
wrong user, exposing a secret, contacting a destination without authority,
spending beyond an approved ceiling, or repeating an irreversible effect
after a crash. Keep live writes and real credentials out of verification.
See the [trust boundaries](../SECURITY-MODEL.md) and
[private reporting policy](../../SECURITY.md). For current order and mail
recovery procedures, see [action evidence and recovery](ACTION-EVIDENCE.md).

## OWASP Top 10 for LLM Applications · 2025 edition

Cross-reference [OWASP GenAI Security Project](https://genai.owasp.org/llm-top-10/).
Each row separates a concrete check from a remaining operational risk.

| Risk | Existing control or test in this candidate | What still needs validation |
|---|---|---|
| LLM01 Prompt injection | The dispatcher records foreign sources. The database check covers restart and 11 source channels. Short confirmations require a single eligible pending request. | The marker is scoped and expires. Test multi-turn and cross-channel propagation with independent reviewers. |
| LLM02 Sensitive information disclosure | Synthetic account and document tests exercise group filtering, scoped access and revocation. Screenshots require an approved tool. | Audit transcripts, backups, logs, attachments and every outbound integration for personal data. |
| LLM03 Supply chain | Locked npm install, recorded package inventory, release verification controls and explicit model routes. | Pin and attest the actual release image. Review optional native dependencies and third-party tools separately. |
| LLM04 Data and model poisoning | Superseded facts, conflicting sources and per-revision skill evidence have regression checks. | Measure hostile and stale data over time. Validate reviewer independence and revocation in real use. |
| LLM05 Improper output handling | Strict JSON, typed arguments and a fixed set of fields and source IDs for linked decisions. | A well-formed amount can still be wrong. Check important numbers against authoritative records before release. |
| LLM06 Excessive agency | Per-plan browser approval, single-use approvals, leaf-only helper tools, action ledger and emergency stop tests. | Enforce host privilege separation in existing installations. Review actual network, container and phone-provider policy. |
| LLM07 System prompt leakage | The linked reader has a narrow system prompt, no writable tools and no personal context. | Treat all prompts as potentially visible. Validate secret isolation and redaction in every adapter. |
| LLM08 Vector and embedding weaknesses | Scoped retrieval checks and active-reference selection. The linked benchmark intentionally uses known IDs. | Check access filtering through all index, summary and deletion paths with multiple real tenants. |
| LLM09 Misinformation | Exact answer grading, missing-information cases and per-case failure data. Technical success and task acceptance are separate. | Human review and deterministic calculations remain necessary for financial and binding decisions. |
| LLM10 Unbounded consumption | Response and retry limits plus opt-in shared reservations before model attempts and helper dispatch. | Enforce provider-level caps, background accounting and isolation of external tools. Reconcile unresolved attempts. |

## Reproduce the checks

After a locked install, run from the project root on Linux with Node 22 or
newer and npm with `sbom` support.

```sh
npm run typecheck
node scripts/npm-inventory.mjs ./inventory
node --import tsx artifacts/api-server/scripts/check-linked-decision.mjs
```

The inventory writer creates two CycloneDX JSON files in an empty directory.
One covers the installed npm tree and one uses `--omit=dev`. It runs offline
with lifecycle scripts disabled. The inventories depend on platform, npm
version and the installation. They exclude the OS, browsers, other language
environments, images and optional packages absent from this installation.
The reviewed Linux tree contained 789 components with development packages
and 192 with development packages omitted. A lockfile-only scan failed on
a stale mockup workspace and optional WASM dependencies. Do not describe the
installed-tree inventory as all possible targets.

Run `node artifacts/api-server/bench/regression/log-privacy.mjs` to exercise
production JSON serialization with synthetic errors. The shared Pino logger
keeps a short diagnostic for direct exceptions and the top-level `err`,
`error` and `cause` fields. It preserves known error categories, SQLSTATE,
selected network codes and HTTP status. Use a fixed event description and
separate safe fields for context. Keep credentials, private URLs and user
data out of log messages, other fields and nested payloads. Application
filtering does not sanitize upstream proxies, third-party logging, previous
records or arbitrary free text. Restrict log access and retention accordingly.

Use an isolated PostgreSQL server with a disposable administration URL in
`ADMIN_DATABASE_URL` for the next group. Each check creates test databases.

```sh
node lib/db/check-migrations.mjs
node artifacts/api-server/scripts/check-source-marks.mjs
node artifacts/api-server/scripts/check-team-budget.mjs
node artifacts/api-server/scripts/check-skill-learning-sql.mjs
```

The local regression includes eight simultaneous attempts to confirm one
pending draft, cold process restarts, a changed scope, database unavailability
and duplicate helper reservations. Cloud identity, messaging and document
providers use fixtures. A passing result says nothing about credentials,
network segmentation or compliance on a customer's installation.

## Upgrade notes

- The source marker requires migration 0025. Deploy migrations before the
  service and test the rollback on a private copy. Older unscoped one-off
  approvals must be requested again after the hash change. Review outstanding
  task-wide MCP grants separately.
- A bare yes applies only to a single pending request in the same chat.
  Multiple drafts need an explicit approval ID or a dashboard decision.
  High-risk actions keep their dashboard gate.
- Use `LUKAS_HOST_APPROVAL=true` on existing installations where host
  execution is allowed. A UI decision does not isolate a shell. Restrict its
  OS account, mounts, container access and network privileges independently.
- [Budget tables](BUDGET.md) need operator-provisioned rates and per-attempt
  ceilings. No money or live provider account is provisioned by these tests.
- Revoke previously exposed credentials at their issuers and rotate any
  dependent services. Confirm a tested alternate login before changing SSH
  access. This review has not changed either system.

## External assessment

The [independent assessment handoff](EXTERNAL-ASSESSMENT.md) is an unfilled
scope and publication template. No third-party finding or sign-off is implied.
