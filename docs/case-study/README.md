# Measuring token efficiency in L.U.K.A.S.

Status of implementation: 16 November 2026. Study protocol version 2 Productive archives were reviewed; still no proven result of a controlled paid test series and no confirmed production savings.

## Question and previous findings

Is the same LUKAS more economical for comparable, successfully completed tasks without deteriorating the quality? Chat coding, telephony, public website and autonomous background work are different areas. Lower overall consumption with less use does not answer this question.

Public test cases use only synthetic sample figures; real measurement reports and results do not belong in the repository.

## Data and mapping

- In addition, orders receive measurement version, task type, hash of input, deployment revision and optionally a predefined Serie/Fall-ID with acceptance criterion.
- Each central model trial stores job/root job/subtask, Channel, model/provider, Routing Profile, Phase, Status, Duration, and Disjoint Eingabe-/Ausgabe-/Cachewerte. Accessible Provider Response IDs, Reported Model, and Numerical Raw Usage Fields form the proof.
- Regeln/Wissen, dialog, tool results and schemes are recorded as contextual quantities in characters. These are **not** exact token shares. Providers do not report their own token counter for each prompt section. Such shares are not invented.
- Direct website views that only provide a usage receipt will receive a single receipt marked explicitly as `nurBeleg`. Missing or invalid provider values will never be at a metered zero cost. A failed or interrupted stream may contain unobserved consumption.
- Order types are a free heuristic description, not an assertion of the same difficulty, no additional classification model calls.

## Decrease and index

`antwort` means only “created response”. An independent acceptance must be stored separately via the authenticated owner API with reviewer and receipt. The entries are append-only; corrections add to a newer entry. There is no model tool that certifies itself success.

Key metric per identical case: **all measured tokens of the associated attempts divided by the number of independently confirmed successes**. Sub-commission and parent are not double-added, along with success rate, Aufruf-/Fallback-/Fehlerzahlen, model mix, time and cache values.

A descriptive judgment `besser`, `schlechter` or `aehnlich` requires:

1. Same channel, task type, Serien-/Fall-ID, input hash and pre-determined acceptance criterion
2. At least three repetitions in each window and at least one confirmed success per window.
3. All contracts including subcontracts completed, all trials fully measured and all results taken. Cross-border or open contracts prevent the judgment for their group.
4. Two completed UTC windows of equal length, standard are the last seven completed UTC days and the seven before them.

More than 5% fewer tokens per success means “better” in the case under investigation, more than 5% more means “worse”. Within ±5% means “similar”. The 5% is a predefined descriptive tolerance, not a statistical significance test; three repetitions is a minimum test, not a reliable estimate for all tasks.

Without these conditions, the judgment `nicht_belastbar` is, with specific reasons: normal chat weeks without identical cases accepted do not receive a fabricated statement, they continue to provide a consumption monitoring by area.

Dynamic memory, changing Modelle/Prompts and external states can change the result. Even identical tasks in the normal production system therefore do not prove a causal effect of a single optimization. A causal A/B-Test would require frozen states and a separately controlled experiment; that would be a different test than normal use.

## Access and proof

The evaluation can be accessed via the same protected data source for dashboard, agent and CLI. Start and end and a separate earlier base period can be explicitly selected. Windows must be the same length and must not overlap. A maximum of 90 days per window and 180 days apart; more than 20,000 documents are not silently shortened.

Full exports contain a SHA-256 via the JSON without `nachweis`, with recursively lexicographically sorted object keys and unchanged array order. It proves the unchanged nature of a secured export, not an independent certification of the provider. A common database reading stand combines aggregates, individual receipts and acceptances. The internal sum reconciliation explicitly mentions differences; this is not invoice reconciliations.

### Checking without dashboard login

30 seconds after server start and hourly after that, a pure database run checks the daily archive. `lukas_verbrauch_berichte` Filed down: Several Prozesse/Neustarts You'll use the same day ID. Successful reports are reused; errors are retried every hour; no model is called.

Summaries are available as `LUKAS_EFFIZIENZ` in the private Railway runtime log: `art=gesamt`, `bereich` or `vergleich`, each with identical report ID, status and SHA-256. They do not contain Prompt-/Antworttexte, criteria, phone numbers or credentials. Full raw documents remain available in the protected API or under `GET /api/lukas/verbrauch/archiv/:id`. If Archiv/Logs is missing or outdated, the gap is reported; do not close out code on working production.

The supplemented log view checks the canonical archive hash before each issue. Comparisons call series, case, a hash of the full comparison key, acceptance numbers, measured tokens and model mix. The hash of the comparison key binds channel, task type, series, case, input hash, and identical acceptance criterion without logging the texts. `kalenderwoche` separates ISO calendar weeks into UTC, names the days covered, and identifies incomplete weeks. Live seconds remain separate, all views of an archive have the same report ID, SHA-256 and the same data status, repetitions of the same report are deduplicated, overlapping archives are never added. Historical reports are not changed and missing decreases are not added.

## Useful test tasks and 20 euro framework

`cases.json` defines four tasks including usable results: tracker evaluation code, measurement analysis, Anfrage-/Projektbriefvorlagen The maximum amount of the fees per area is 5 euros, and equivalence is achieved by the same tasks and criteria, not by the intentional spending of the same amounts.

The test client will address the same authenticated chat API as the dashboard, create normal conversations and do not change routing, tools, memory, or approval checks. There is no test AI and no artificial markings of success, and the result also appears in the normal chat history.

```sh
# Preview the plan or perform a free dry run
node scripts/lukas-case-study.mjs plan
node scripts/lukas-case-study.mjs test --case tracker-auswertung

# Save the authenticated report and verify its hash
node scripts/lukas-case-study.mjs report --von 2026-10-24 --bis 2026-11-06 --out case-study-results/baseline.json

# Export the immutable report from the private runtime log
# Verify the report ID and archive hash confirmed by the server
node scripts/lukas-case-study.mjs report --archiv usage-v2-2026-11-15 --out case-study-results/archive-20261115.json

# Run one paid task only after confirming funds
# and arranging continuous operator oversight of the budget
node scripts/lukas-case-study.mjs test --case tracker-auswertung --execute --funding-confirmed --supervised-budget --out case-study-results/tracker-01.json

# Accept only after independent verification. Supply the reviewed artifact or test log as evidence.
node scripts/lukas-case-study.mjs accept --auftrag AUFTRAGS_ID --result erfolgreich --evidence case-study-results/tracker-01-tests.txt
```

Access tokens come from the existing secure environment, not the prompt or source code. `test --execute` requires `LUKAS_API_TOKEN`; `report` can use the optional read token. Exports are private and excluded by default from the git.

**Not yet an automatically enforceable Euro cap:** The client intentionally performs only one supervised task and does not blindly repeat errors. Before paid runs, charges, valid provider prices, currency conversion and reserve for further calls must be clarified. Without these conditions, no automatic 20-euro run will be started and no exact Euro settlement from token numbers will be claimed.

Telephony requires a separate real audio test, and a chat simulation is not a telephony test, so the chat cases are not given as proof of better telephony.

## Known limits of overall coverage

GPT Live reports seconds measured in this system; these remain separate from text tokens. Audio transcription, Telnyx and ElevenLabs are not fully integrated as Token-/Eurobelege. Direct Python provider calls on the VPS are missing from the central individual measurement and are not invented retroactively. SDK internal tests without their own usage response cannot be measured individually. Old periods without individual documents cannot be subsequently converted into controlled cases.

This implementation improves verifiable access and enables the case study; it does not yet demonstrate a comprehensive reduction in consumption or costs.

## Validation

Local: Full Typecheck/Regressionslauf, 133 UI tests and builds of API, dashboard, landing page and mockup. New regressions check fixed time periods, channels, identical cases, Fehler-/Unterauftragskosten, missing acceptances, missing provider values, context limits, and the permissions of the optional read token. Usage documents with missing values or impossible cache amount are rejected separately. CLI checked dry and against a local HTTP test server: normal chat API, unchanged prompt, separate acceptance, no duplicate execution with existing export, no start without Aufladungs-/Budgetkontroll-Schalter. No paid model call.

Local native PostgreSQL run passed: new installation, upgrade, partial upgrade, asynchronous Auftrags-/Aufrufmessung, acceptance storage, sum reconciliation, source-side export hash and canonical archive hash still verifiable after JSONB storage, as well as reuse of the unchanged daily archive. The CI is supplemented but not yet executed on the remote branch, and it also checks the migration chain and the true PostgreSQL persistence of orders, single vouchers, acceptances, sum reconciliation, export hash and immutable daily archive. Deployment and real production demand are verified separately and only afterwards described as successful.

## Delivery status

The original PR #42 measurement has been merged since November 7th. The private productive daily archives and measurement version 2 were tested on November 15./16.. The log view and archive client additions described here must also be verified via CI and after deployment. A successful synthetic test is not a paid run and is not an independent acceptance of a real LUKAS task. Without reading API access, the raw documents are still not fully accessible via the logs. access values are not stored in chats or in the repository.

Browser check: Component tests pass. A real Chromium run has been tried but fails locally due to the prohibited Unix socket generation.
