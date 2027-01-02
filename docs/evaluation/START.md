# Start the evaluation

[Deutsch](START.de.md) · [All materials](README.md) · [Evaluation proposal](../engineering/FIT-REVIEW.md) · [Tasks for participants](USER-STUDY.md)

**2 January 2027 edition for [v0.9.0](https://github.com/issahareb/Lukas_autonom/tree/f7daea40697ecd02d0e4272cc83f7d9dca680018)** · Only self-hosted Personal and Enterprise installations are in scope. The iPhone app, L.U.K.A.S. Cloud and subsequent changes are excluded. Use this commit for all three parts. Keep this guide and the part C files separate from the source checkout because the tag contains earlier documentation.

```bash
export REV=f7daea40697ecd02d0e4272cc83f7d9dca680018
```

A and B require no provider account, API key or model. C tests answers with people and needs an agreement.

| Part | What you need | Time | What you learn |
|---|---|---|---|
| **A · Smoke test** | Ubuntu 24.04, Node 24, PostgreSQL 16, 10 GiB of free space, a dedicated account without privileges | A few minutes after setup | Access of 50 test accounts, retrieval of 100 corrections, recovery in a second database cluster |
| **B · Access, crashes, recovery** | Linux with Bash, Node 22 or 24, PostgreSQL 16, Chromium for the browser checks | Depends on test hardware | Separate companies, bounded approvals, no duplicate external effect after a crash |
| **C · Tasks with participants** | Your own test instance, model access with a spending limit, participants, consent | About 60 minutes per person | Whether answers are correct and clear, and whether people stay in control |

The [30-day run](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/UBUNTU-30-DAYS.md) follows a passed smoke test.

## A · Smoke test

Check all prerequisites first. Follow the execution section of the [Ubuntu assignment](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/UBUNTU-30-DAYS.md#execution) through the checksum verification immediately after `run_review smoke --wait`. For the smoke test stop before `run_review month`.

The test passes for this revision when the unit exits with code 0, `status.json` contains `PASS` and all checksums match. `HOLD` means that a requirement is missing. The reason follows it.

## B · Access, crashes and recovery

In a fresh checkout, run `git checkout --detach "$REV"` and verify it with `test "$(git rev-parse HEAD)" = "$REV"`. Follow the [review procedure](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/INDEPENDENT-REVIEW.md). The final commands are under "Release review". `fresh-recovery.sh` creates its own database clusters and therefore needs an account without administrator rights.

For the short repetition, set `ENTERPRISE_TEST_SECONDS=60` in “Measure elapsed time” in advance. The 24-hour test is a separate exercise. Run online dependency audits separately from isolated functional tests and record all exit codes.

## C · Tasks with participants

**The study requires a successful full build.** With the same npm findings, the v0.9.0 dependency check will block that step. We prepared only the components required for A and B locally. Part C remains open pending review. Keep the build checks enabled.

```bash
set -euo pipefail
git clone https://github.com/issahareb/Lukas_autonom.git
cd Lukas_autonom
git checkout --detach "$REV"
test "$(git rev-parse HEAD)" = "$REV" || exit 1
npm ci --no-audit --no-fund
npm run build
LUKAS_REQUIRE_MODEL_BUDGET=true npm run start:local
```

After a successful build and startup, the interface is available on the same machine at `http://127.0.0.1:5000`. The local database is in the `.lukas-daten` folder. The interface starts without model access but cannot answer. With `LUKAS_REQUIRE_MODEL_BUDGET=true` the monthly budget from the setup also applies to chats.

The [participant guide](USER-STUDY.md) contains twelve tasks, sample documents, answers and a record sheet.

## Internal checks on 2 January 2027

The project team recorded these [measurements and exit codes](results/v0.9.0-2027-01-02.json) for the commit above. No independent review or certification by Fraunhofer FIT is claimed.

### A · Ubuntu smoke test passed

On 2 January 2027 the [unmodified v0.9.0 tag](https://github.com/issahareb/Lukas_autonom/actions/runs/53244611095/job/164887561824) passed the formal smoke test from 03:53:11 to 03:53:57 UTC. A dedicated unprivileged user ran the unchanged review script in an isolated systemd unit on Ubuntu 24.04.5 LTS with Node 24.22.3 and PostgreSQL 16.16. The unit exited with code 0. The status file confirmed the revision, `smoke` mode and `PASS`. All ten checksums matched. Both verifiers ran again against the original build.

A [separate run of the proposed correction](https://github.com/issahareb/Lukas_autonom/actions/runs/53244611095/job/164887562218) at commit `b34ef515d73d` passed the same checks on another host. The [results and checksums for both runs](results/ubuntu-smoke-2027-01-02.json) are recorded separately by commit. The Ubuntu smoke test excludes the npm audit and the Enterprise browser regression from part B.

The earlier local attempt on Debian 13 returned `HOLD POSTGRES` (exit 2). Its separate component checks using locally extracted PostgreSQL 16.16 remain in the original record. The table below summarizes the v0.9.0 Ubuntu run.

| Measurement | Observation |
|---|---|
| Corrections in five databases | Baseline 0/100, after approval 100/100, after restart 100/100, recall paused 0/100. No wrong transfers or model calls. This measures selection of notes for the context. |
| Company accounts | 50 accounts across five groups, 170 requests, seven expected denials and one restart. |
| Documents, roles and Personal | Three short tracks of three cycles each. A total of 144 requests, 48 denials and three restarts. No minimum shared interval required or demonstrated. |
| Recovery | Verified 20,019 rows across 22 tables, four sequences and four actions in a second cluster on the same host. Two blocked starts, no automatic resend. One row created after the snapshot was missing as expected. |
| Verification | Semantic storage, `verify-readiness.mjs` in `smoke` mode and `soak-review.mjs` with a zero minimum duration passed. All ten SHA-256 checksums matched. |

### B · Local security and recovery checks

| Check | Observation |
|---|---|
| Approvals | All 87 cases in `check-consent.mjs` passed. For `browser_do` these included R3, plan changes, session and conversation changes and replay. The SQL test allowed exactly one of eight concurrent redemptions. |
| Crashes | The full `crash-matrix.mjs` without `--smoke` covered 105 process exits. It recorded 30 confirmed and 35 unresolved actions, no duplicate effects and no false successes. A separate set of 15 lost replies also produced no duplicates. |
| Isolation | The separate isolation test ran for 63 seconds against a 60-second target. Verification confirmed 13 cycles, 189 requests, 64 denials and one restart. |
| Recovery | `fresh-recovery.sh` removed the source cluster before restoration. Personal checked 69 tables and detected both a wrong digest and a truncated history. Enterprise verified the 20,019 rows in the new cluster. |
| Other checks | Delivery and order time zones, SMS interruption, order restart, MCP permissions, local SSH transport, host policies and the cross-instance emergency stop passed. |

**Repeated checks.** The original browser executable was missing. The approval demo and SSO test passed with Chromium 153. During the Enterprise regression the service was unreachable once after the fixed 1.6-second restart wait. An unchanged run on a clean database with no parallel tests passed. The original test used a fixed delay. Actual startup time on the failed attempt was not measured.

**Dependencies.** The strict npm check failed. The complete graph contained three high and three moderate package findings. The runtime graph had one high finding, already included in the six. The separate browser service returned none. This snapshot does not establish exploitability. Separately, `npm ls --all` reported eight previously documented peer dependency issues. Local compatibility checks passed. Assess and retest the findings before approval.

**Follow-up outside the tag.** [Draft #326](https://github.com/issahareb/Lukas_autonom/pull/326) requires the package versions already resolved on `main` as minimum versions. The strict npm audit and separate browser service audit returned zero findings there. The restart test waits for the old process to exit and for a valid readiness response. The local PostgreSQL and Chromium regression passed. The original tag remains unchanged.

**Outstanding checks** include the 24-hour and 30-day runs, the Docker boundary on a dedicated test host, production recovery and independent security assessment. This repetition measured neither code coverage nor mutation score.

### C · Study materials

We recalculated the cleaning quotes, setup price and calendar answer. On Tuesday, 16 January 2029, the longest gap is 30 minutes. Two appointments overlap from 10:00 to 10:30. Part C with participants and a model remains open.

## The six dimensions of Fraunhofer IAIS

[Fraunhofer IAIS](https://www.iais.fraunhofer.de/content/dam/iais/publikationen/studien-und-whitepaper/2023/Fraunhofer_IAIS_Whitepaper_KI-Prueftools.pdf) names six dimensions of trustworthy AI. The table shows where you can start for each one. It is our mapping, not an assessment by the institute.

| Dimension | What you can examine | What is missing |
|---|---|---|
| Autonomy and control | [Approval levels and emergency stop](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/SECURITY-MODEL.md), [approval demo](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/scripts/approval-demo/README.md), tasks 7 to 12 | Observation with independent participants |
| Fairness | No dedicated test exists | Cases with the same request and different names, languages and spellings |
| Transparency | Reasoning steps, sources and tools in the chat, [action ledger](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/ACTION-EVIDENCE.md), tasks 2, 5 and 6 | Assessment of whether lay people understand the display |
| Reliability | [Benchmarks with every failure](../benchmarks/README.md), crash and restart tests from part B | Repetition by third parties, long operation |
| Security | [Security model](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/SECURITY-MODEL.md), [review points](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/SECURITY-REVIEW.md), task 6 | Penetration test by an independent body |
| Privacy | [Data flow per provider](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/operations/README.md#before-connecting-a-provider), [operation with European or local models](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/operations/INFERENCE-MODES.md) | Legal review for the specific use, contracts with providers |

## What to settle before part C

1. **A fixed revision.** A commit or a published version that does not change during the evaluation.
2. **Responsibility.** Who leads the study, who processes data and when it is deleted.
3. **Model and cost.** Which provider, which model and which limit. Chat text goes to that provider.
4. **Participants.** Number, prior knowledge and consent. The tasks use invented documents only.
5. **Assessment.** Your method takes precedence over our record sheet. Fraunhofer FIT describes its own [user-centered quality model for AI systems](https://www.fit.fraunhofer.de/en/business-areas/human-centered-engineering-and-design/HCED_Industry/usable-ai.html).

Please send questions and findings through the [project contacts](../../SECURITY.md). Always report vulnerabilities privately.
