# Evaluation materials

[Deutsch](README.de.md) · [Project home](../../README.md)

**[Start here](START.md)** · A smoke test in two minutes, technical checks without a key or model and [twelve tasks for participants](USER-STUDY.md).

## Which file should I open?

| Audience | Starting point | Decision |
|---|---|---|
| Fraunhofer FIT and other independent evaluators | [German proposal (PDF)](LUKAS-Evaluation-DE.pdf) or [English proposal (PDF)](LUKAS-Evaluation-EN.pdf) | Select the scope and acceptance criteria for an independent evaluation. |
| Security and reliability reviewers | [Complete review kit (ZIP)](https://raw.githubusercontent.com/issahareb/Lukas_autonom/326c6d365f605479994154a3cdb0fce80672096c/LUKAS-Review-Kit.zip) · [technical protocol](../engineering/FIT-REVIEW.md) | Reproduce the checks using synthetic data. Record deviations in the blank review sheet. |
| Ubuntu operator | [30-day assignment](../engineering/UBUNTU-30-DAYS.md) | Check isolation, recovery, permissions and retention in a dedicated environment. |
| Studies with participants | [Twelve tasks with answers](USER-STUDY.md) | Assess answer quality, clarity and human control. |
| Pilot company | [Business trial guide](../engineering/BUSINESS-PILOT.md) | Measure time, errors and cost per completed case against an agreed baseline. |
| Deployment owner | [Operating guide](../operations/README.md) · [confidential reporting](../../SECURITY.md) | Decide whether local controls and residual risks fit the proposed use. |

## Evidence status

These are project-authored proposals and internal tests for [review-rc.1](https://github.com/issahareb/Lukas_autonom/releases/tag/review-rc.1). They document a [fixed revision](https://github.com/issahareb/Lukas_autonom/tree/1587aea99a1082757a21af5aa2a73f0aa5e4ef4b). Later changes on main require a new assessment. On 29 December 2026 we [repeated the smoke test](START.md#what-we-have-repeated-ourselves) on a newer revision with the same results. No institute has certified or endorsed the system.

The feedback check measures context selection. The two-cluster recovery used synthetic data on one host. The short access check cannot establish 30 days of uptime. Answer quality, a real recovery exercise and external validation remain open.

[Verify the downloads with SHA-256](https://raw.githubusercontent.com/issahareb/Lukas_autonom/326c6d365f605479994154a3cdb0fce80672096c/SHA256SUMS). A checksum helps detect changed files. Independent reviewers should keep their own build and original logs.
