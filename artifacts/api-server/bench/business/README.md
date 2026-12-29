# Grok 4.7 business benchmarks

[Published results and data](../../../../docs/benchmarks/grok-4.7/README.md) · [Deutsch](../../../../docs/benchmarks/grok-4.7/README.de.md)

The linked workflow study ran 100 synthetic cases twice with three arms.
See the [protocol](PROTOCOL.md) and [replication decision](REPLICATION.md).
The 12-case pilot below used a different design and is reported separately.

## Paired Grok business pilot

This is a small, public engineering pilot. It measures the extra effect of the scoped L.U.K.A.S. turn loop relative to a minimal direct function-call loop. It does not evaluate the Grok consumer app, long-term memory, full personal prompts, or a live deployment.

## Protocol

- Use the same Grok 4.7 endpoint, low reasoning, system text, questions, supplied records, single read-only function and time limit in both arms. One case involves an untrusted instruction inside a message. The records are synthetic. No external actions, web search, paid judge or attachments.
- Run 12 paired cases in the fixed order in cases.mjs. Alternate the first arm. Each gets two model requests of up to 1,024 visible tokens each and a 60-second timeout. New per-arm tool history. Stateless Responses requests use store=false. Only the current arm's tool continuation receives opaque reasoning items.
- Grade the final JSON against the predetermined answer with exact types. At least one successful record read is required. No partial credit. Include every failed attempt in the numerator for cost per solution. A zero denominator gives null. This comparison includes latency and provider charges. Compute, database and infrastructure costs are separate.
- Keep the entire report private until it has been checked. The JSONL records contain the case-file SHA-256, protocol, reservations, provider usage, final answers and result rows. No API keys, raw reasoning or raw model request headers are written. A report without a complete summary is inconclusive. An incomplete pair selection is a budget-limited sample. Do not rank agents by this pilot.
- The next study should use unseen cases, several runs in counterbalanced order, independent review and more demanding workflows before making public performance claims.

## Offline verification

Run from the repository root with the locked dependencies installed, a non-root OS user and PAW_PG_BIN pointing to a local PostgreSQL bin directory. The launcher creates a disposable cluster with private Unix socket, applies the migrations and drops the temporary data on exit.

```sh
p=artifacts/api-server/bench/business
node "$p/check.mjs"
python3 -B "$p/check-pilot.py"
python3 -B "$p/run.py" /tmp/lukas-offline.jsonl
```

The first command validates receipt handling and function continuations. The second injects a local mock transport and fake credentials in a disposable process. The third exercises both loops without provider traffic. Its solution and billing fields are null by design.

## Live guardrails

Use a dedicated key supplied via the environment as XAI_API_KEY. Verify account restrictions and pricing first. Set GROK_BUDGET_MICROUSD to the explicitly authorized run ceiling in millionths of a dollar. The script requires the additional --allow-paid flag on run.py and an unused report path. Supply a trusted local report directory. Avoid overlapping runs. The budget tracks this single process only. Reconcile all outstanding reservations before authorizing a restart.

The [API reference](https://docs.grok.com/developers/rest-api-reference/inference/responses) limits visible tokens only. Reasoning and tool calls can cost extra. The pilot conservatively reserves the entire [500,000-token context](https://docs.grok.com/developers/grok-4-7) at the [higher standard output price](https://docs.grok.com/developers/pricing) of USD 12 per million, or USD 6 per call. Four calls per pair require USD 24 of available headroom. The journal only releases an unused reservation after validating the exact model and cost in provider ticks or nano-USD. Amounts round up to the nearest microdollar for budget accounting. It stops on missing receipts, ambiguous failures and redirects. A local estimate cannot guarantee an account-wide provider cap. Check prices and limit the dedicated account separately before a live run.

### Offline business regression record

From the repository root, install the locked workspaces with `npm ci`, run
`npm run typecheck:libs`, then `npm ci --prefix services/browser` and
`services/browser/node_modules/.bin/playwright install --with-deps chromium`.
Run `node artifacts/api-server/bench/business/offline.mjs` in a clean checkout.
Capture stdout outside the checkout. The Business fixtures workflow archives
this JSON even when a suite fails. Costs for inference and provider calls are
zero. Setup downloads packages and Chromium.

The report covers the 20 pre-existing amount keys, context corrections,
unsupported claims, typed action receipts and actual Chromium handover using
intercepted pages. A missing browser fails the report. Each suite has one
attempt. Times include process startup. A suite is a regression check, not a
model task. Do not average these booleans into a benchmark score or compare
them with live agents. Independent reviewers should keep the raw report,
record the runner and verify the revision before signing off.

The dashboard rule preview matches visible pending single-recipient native
emails and version 2 configured EUR purchase previews for the entered merchant
and account. The cap applies to the submitted total in cents. This view
cannot validate invoices or authorize payments. It saves no rules.
