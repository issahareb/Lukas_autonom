# Shared core · `@workspace/lukas-core`

[Deutsch](README.de.md) · [Contributing](../../CONTRIBUTING.md) · [Glossary](../../docs/GLOSSARY.md)

## Standalone use

Original code in this directory is under [Apache-2.0](LICENSE).
See [NOTICE](NOTICE) and dependency licenses. After `npm ci` at the
repository root, `npm run pack:core` creates a [standalone package](PORTABLE.md)
in `dist/` without AGPL adapters. The full workspace also uses the AGPL
packages `@workspace/db` and `@workspace/integrations-openai-ai`.

The [personal API](../../artifacts/api-server) and [Enterprise](../../services/enterprise/README.en.md)
use the same library for common decisions. Each product owns its data,
permissions and entry points. A module in this workspace must remain usable
without importing either product.

| Question | Start here |
|---|---|
| Which model can serve this request? | [Router](src/model/model-router.ts), [route policy](src/model/route-policy.ts) and [client](src/model/model-client.ts) |
| What fits in context? | [Window](src/model/context-window.ts), [compaction](src/model/compact.ts), [result store](src/model/result-store.ts) |
| What may an agent do next? | [Loop](src/agent/agent-loop.ts), [round policy](src/agent/rounds.ts), [action ledger](src/agent/action-ledger.ts) |
| How are inputs and files checked? | [Arguments](src/agent/argument-schema.ts), [strict JSON](src/agent/strict-json.ts), [file validation](src/agent/file-validation.ts) |
| How is a memory result selected? | [Relevance](src/agent/memory-relevance.ts) and [reciprocal rank fusion](src/agent/rrf.ts) |
| Where does usage come from? | [Per-task receipts](src/usage/job.ts), [methodology](src/usage/methodology.ts), [reservations](src/usage/reservation.ts) |
| How can a product supply its own behavior? | [Hooks](src/hooks.ts), including the persistent budget integration |

Use package imports such as `@workspace/lukas-core/model/model-client`.
Keep existing field names, tool IDs and saved values stable. The personal API
also exposes compatibility exports. When changing a shared rule, test both
products. Distinguish usage missing from a provider response from measured
zero consumption.

From the repository root, with dependencies installed, run the following
local checks. The protocol fixture needs a loopback socket.

```bash
(cd artifacts/api-server && node scripts/check-core.mjs)
npm run test:offline-core -w @workspace/api-server
node services/enterprise/build.mjs
```

For tests that exercise the application against PostgreSQL, follow the
[separate database procedure](../../docs/engineering/INDEPENDENT-REVIEW.md).
