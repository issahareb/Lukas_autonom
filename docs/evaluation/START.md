# Start the evaluation

[Deutsch](START.de.md) · [All materials](README.md) · [Evaluation proposal](../engineering/FIT-REVIEW.md) · [Tasks for participants](USER-STUDY.md)

Three parts can start separately. A and B need no contact with us, no account, no API key and no model. C tests answers with people and needs an agreement.

| Part | What you need | Time | What you learn |
|---|---|---|---|
| **A · Smoke test** | Ubuntu 24.04, Node 24, PostgreSQL 16, 10 GiB of free space, a dedicated account without privileges | About 30 seconds of preparation, about 1 minute of testing | Access of 50 test accounts, retrieval of 100 corrections, recovery in a second database cluster |
| **B · Access, crashes, recovery** | Linux with Bash, Node 22, PostgreSQL 16, Chromium for the browser checks | Under 20 minutes without the long run | Separate companies, bounded approvals, no duplicate external effect after a crash |
| **C · Tasks with participants** | Your own test instance, model access with a spending limit, participants, consent | About 60 minutes per person | Whether answers are correct and clear, and whether people stay in control |

The [30-day run](../engineering/UBUNTU-30-DAYS.md) follows a passed smoke test.

## A · Smoke test

Follow the execution section of the [Ubuntu assignment](../engineering/UBUNTU-30-DAYS.md#execution) up to and including `run_review smoke --wait`. Set `REV` to the commit you want to evaluate.

The test passes when `status.json` contains `PASS` and all checksums match. `HOLD` means that a requirement is missing. The reason follows it.

## B · Access, crashes and recovery

Follow the [review procedure](../engineering/INDEPENDENT-REVIEW.md) from top to bottom. The final commands are under "Release review". `fresh-recovery.sh` creates its own database clusters and therefore needs an account without administrator rights.

## C · Tasks with participants

```bash
git clone https://github.com/issahareb/Lukas_autonom.git && cd Lukas_autonom
git checkout --detach "$REV"
npm ci --no-audit --no-fund
npm run build
LUKAS_REQUIRE_MODEL_BUDGET=true npm run start:local
```

The build takes about two minutes because it runs all tests that need no database. The interface is then available on the same machine at `http://127.0.0.1:5000`. Data stays in the `.lukas-daten` folder. The interface starts without model access but cannot answer. With `LUKAS_REQUIRE_MODEL_BUDGET=true` the monthly budget from the setup also applies to chats.

The [participant guide](USER-STUDY.md) contains twelve tasks, sample documents, answers and a record sheet.

## What we have repeated ourselves

On 29 December 2026 we followed parts A and B on a fresh clone of [`6604f17a`](https://github.com/issahareb/Lukas_autonom/tree/6604f17a4e390deafd549965535e15e304a01e15) with four processor cores. This is a check by the project team and does not replace yours.

- **A passed.** 100 of 100 corrections, 50 test accounts in five groups and 20,019 records in the second cluster. These are the same figures as in the proposal of 26 December. Our container has no systemd. We reproduced the isolation with a separate network namespace and `no-new-privs`.
- **B passed.** All commands for access, crashes and recovery completed. We shortened the isolation run to 60 seconds.
- **C was checked technically only.** Building and starting work. The answers have been recalculated. We have not run the tasks with participants or a model.
- **Not run.** 24 hours, 30 days, a production recovery and the Docker command boundary on a separate machine.

## The six dimensions of Fraunhofer IAIS

[Fraunhofer IAIS](https://www.iais.fraunhofer.de/content/dam/iais/publikationen/studien-und-whitepaper/2023/Fraunhofer_IAIS_Whitepaper_KI-Prueftools.pdf) names six dimensions of trustworthy AI. The table shows where you can start for each one. It is our mapping, not an assessment by the institute.

| Dimension | What you can examine | What is missing |
|---|---|---|
| Autonomy and control | [Approval levels and emergency stop](../SECURITY-MODEL.md), [approval demo](../../scripts/approval-demo/README.md), tasks 7 to 12 | Observation with independent participants |
| Fairness | No dedicated test exists | Cases with the same request and different names, languages and spellings |
| Transparency | Reasoning steps, sources and tools in the chat, [action ledger](../engineering/ACTION-EVIDENCE.md), tasks 2, 5 and 6 | Assessment of whether lay people understand the display |
| Reliability | [Benchmarks with every failure](../benchmarks/README.md), crash and restart tests from part B | Repetition by third parties, long operation |
| Security | [Security model](../SECURITY-MODEL.md), [review points](../engineering/SECURITY-REVIEW.md), task 6 | Penetration test by an independent body |
| Privacy | [Data flow per provider](../operations/README.md#before-connecting-a-provider), [operation with European or local models](../operations/INFERENCE-MODES.md) | Legal review for the specific use, contracts with providers |

## What to settle before part C

1. **A fixed revision.** A commit or a published version that does not change during the evaluation.
2. **Responsibility.** Who leads the study, who processes data and when it is deleted.
3. **Model and cost.** Which provider, which model and which limit. Chat text goes to that provider.
4. **Participants.** Number, prior knowledge and consent. The tasks use invented documents only.
5. **Assessment.** Your method takes precedence over our record sheet. Fraunhofer FIT describes its own [user-centered quality model for AI systems](https://www.fit.fraunhofer.de/en/business-areas/human-centered-engineering-and-design/HCED_Industry/usable-ai.html).

Please send questions and findings through the [project contacts](../../SECURITY.md). Always report vulnerabilities privately.
