# Independent security assessment handoff

**Status: awaiting an independent assessor.** This is a scope proposal.
It grants no access and contains no assessment results.

## Before the assessment

The owner and assessor agree in writing on the precise build, test environment,
accounts, duration, allowed activities, limits, stop conditions, escalation
contact, evidence handling, retention and publication. Record conflicts of
interest, funding and excluded components. Use a disposable deployment with
synthetic tenants and delivery sinks. Keep production, customers and third
parties outside the engagement. No payments, messages or model spend are
authorized by this document.

Give the assessor a source commit, dependency lock, image digest, deployment
diagram, configuration with secrets removed, data inventory, permission matrix
and the [security model](../SECURITY-MODEL.md). Distinguish application controls
from independently enforced network and process boundaries. Preserve the
assessor's right to report limitations and disagree with the project team.

## Questions for the assessor

| Area | Expected evidence |
|---|---|
| Identity and tenants | Independent account and document access decisions, including revocation and active sessions |
| Approval and external content | Authority trace from user intent through the action decision to a synthetic receipt |
| Shell, browser, wallet | Inventory of processes, mounted volumes, reachable services, credentials and default permissions |
| Costs and retries | Reservation, settlement and operator resolution for ambiguous outcomes |
| Recovery | Held copy, restoration evidence, revoked permissions and reconciliation before resuming |
| Operations | Observed outage, notification delivery, handling of missing monitor signals and escalation |

The [internal review](SECURITY-REVIEW.md) is background material. The
[isolated recovery and transport run](https://github.com/issahareb/Lukas_autonom/actions/runs/52350661978)
used real OpenSSH on loopback and local Docker with synthetic data. It does
not establish isolation on a separate operator-managed host. Record the
actual topology, versions and residual risks in any independent report.

## Findings and publication

Use the [private reporting channel](../../SECURITY.md) for sensitive findings.
Stop on real data exposure, unexpected charges or unintended external effects.
Assign a remediation owner and due date privately. Track the affected build,
risk, resolution, new build and independent retest verdict per finding.
Keep unresolved items visible. Have the assessor review redactions before
publishing a dated summary and link to their original report when permitted.
Never publish raw secrets, customer content or operational attack details.

## Blank public summary

- Assessor, independence statement, funding and dates
- Product, revision, image digest and deployment model
- Included and excluded components, methods and constraints
- Counts by severity and by status, including unresolved findings
- Remediation versions, independent retest date and remaining risk
- Scope of permitted disclosure and link to assessor's signed report

A prepared scope, internal results or an empty table cannot substantiate
a claim that an independent penetration test has taken place.
