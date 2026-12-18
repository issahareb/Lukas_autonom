# Shared core · `@workspace/lukas-core`

[Deutsch](README.md) · [Contributing](../../CONTRIBUTING.md) · [Glossary](../../docs/GLOSSARY.md)

The [personal API](../../artifacts/api-server) and [Enterprise](../../services/enterprise/README.en.md)
use the same library for common decisions. Each product owns its data,
permissions and entry points. A module in this workspace must remain usable
without importing either product.

| Question | Start here |
|---|---|
| Which model can serve this request? | [Router](src/modell/model-router.ts), [route policy](src/modell/route-policy.ts) and [client](src/modell/model-client.ts) |
| What fits in context? | [Window](src/modell/context-window.ts), [compaction](src/modell/verdichten.ts), [result store](src/modell/ergebnis-ablage.ts) |
| What may an agent do next? | [Loop](src/agent/arbeitsschleife.ts), [round policy](src/agent/runden.ts), [action ledger](src/agent/aktionsbuch.ts) |
| How are inputs and files checked? | [Arguments](src/agent/argument-schema.ts), [strict JSON](src/agent/strict-json.ts), [file validation](src/agent/file-validation.ts) |
| How is a memory result selected? | [Relevance](src/agent/memory-relevance.ts) and [reciprocal rank fusion](src/agent/rrf.ts) |
| Where does usage come from? | [Per-task receipts](src/verbrauch/auftrag.ts), [methodology](src/verbrauch/methodik.ts), [reservations](src/verbrauch/reservierung.ts) |
| How can a product supply its own behavior? | [Hooks](src/haken.ts), including the persistent budget integration |

Use package imports such as `@workspace/lukas-core/modell/model-client`.
Keep existing field names, tool IDs and saved values stable. The personal API
also exposes compatibility exports. When changing a shared rule, test both
products. Distinguish usage missing from a provider response from measured
zero consumption.

From the repository root, with dependencies installed, run the following
local checks. The protocol fixture needs a loopback socket.

```bash
(cd artifacts/api-server && node scripts/check-kern.mjs)
npm run test:offline-core -w @workspace/api-server
node services/enterprise/build.mjs
```

For tests that exercise the application against PostgreSQL, follow the
[separate database procedure](../../docs/engineering/INDEPENDENT-REVIEW.md).
