# Architecture

[German diagrams and design notes](ARCHITECTURE.de.md) · [Security model](SECURITY-MODEL.md) · [Deployment guide](operations/README.md)

Personal and Enterprise share a [TypeScript core](../lib/lukas-core/README.md). Their entry points, authorization contexts and storage boundaries differ. The diagram follows a Personal request.

```mermaid
flowchart LR
    UI[React dashboard] --> Auth[API authentication]
    Auth --> Routes[Express routes]
    Visitors[Public visitors] --> Public[Restricted public routes]
    Phone[Phone provider] --> Voice[Live session]
    Routes --> Agent[Agent loop]
    Goals[Scheduled work] --> Agent
    Agent --> Router[Model routing]
    Router --> Provider[Local or external model]
    Agent --> Policy[Tool policy]
    Policy -->|Approved action| Executor[Tool executor]
    Policy -->|Request approval| UI
    Executor --> Sandbox[Isolated worker]
    Executor --> Services[External services]
    Agent <--> DB[(PostgreSQL)]
    Executor --> DB
    Voice --> Provider
    Public --> Provider
```

## From message to response

1. The [dashboard](../artifacts/lukas-ui/src) sends a message and any attachments. The [API server](../artifacts/api-server/src) selects the authenticated route and conversation.
2. [Prompt construction](../artifacts/api-server/src/lib/system-prompt.ts) combines instructions, relevant context and tool descriptions. [Tool selection](../artifacts/api-server/src/lib/tool-selection.ts) reduces the set presented to the model. Selection is independent of permission.
3. [Routing](../lib/lukas-core/src/model/model-router.ts) chooses a model profile for the task. The [client](../lib/lukas-core/src/model/model-client.ts) adapts provider requests and records usage. Provider capabilities, context limits and cache accounting vary.
4. The model returns text or requests tools. [Policy](../artifacts/api-server/src/lib/policy.ts) evaluates each request. When approval is required the dashboard shows a scoped request. A model cannot grant itself access.
5. The [agent loop](../lib/lukas-core/src/agent/agent-loop.ts) incorporates tool results and monitors repetition and resource limits. Selected external actions have [receipt checks](../artifacts/api-server/src/lib/action-receipts.ts). They cover specific claims and cannot verify arbitrary prose.

## Browser interaction

Public page retrieval and an interactive browser session have different permissions. The interactive worker uses Playwright and a persistent profile. Session cookies may survive container restarts. Treat profile volumes as credentials.

```mermaid
sequenceDiagram
    participant A as Agent
    participant P as Policy
    participant B as Browser worker
    participant S as Site
    A->>P: Request a specific sequence of steps
    alt Authorized
        P->>B: Send plan with credential placeholders
        B->>B: Resolve placeholders inside the worker
        B->>S: Execute the steps in order
        S-->>B: Updated page
        B-->>A: Step results and optional screenshot
    else Approval required
        P-->>A: Await operator decision
    end
```

The [worker script](../artifacts/api-server/src/lib/browser-operator-script.ts) stops after a failed step. A screenshot may reach a vision model. Check the [data boundaries](SECURITY-MODEL.md#data-handling-and-spending) before opening private pages.

## Memory and evidence

[Memory writing](../artifacts/api-server/src/lib/memory-writer.ts) stores observations and claims with evidence metadata. [Retrieval](../artifacts/api-server/src/lib/memory-retrieval.ts) selects material for the current request. A stored claim can still be wrong. Check the original source, its date and conflicting evidence before acting. Public conversations have a separate context and must not expose the operator's private history.

## Background work and restart

[Autonomy](../artifacts/api-server/src/lib/autonomy.ts) runs periodic and event-driven work. Goals can outlive an HTTP request. The [recovery path](../artifacts/api-server/src/lib/run-recovery.ts) identifies interrupted episodes and provides saved checkpoints to later work. Missing checkpoints, ambiguous remote outcomes and service timeouts require reconciliation. Check the [action ledger](../artifacts/api-server/src/lib/action-ledger.ts) and the external service before retrying.

[Daily usage](../artifacts/api-server/src/lib/daily-budget.ts) and per-turn limits address different risks. Operators should configure both and use external spending limits where available.

## Enterprise and developer entry points

- [Enterprise](../services/enterprise/README.md) uses its own application and permission model. Keep each organization's database and secrets separate.
- [OpenAPI](../lib/api-spec/openapi.yaml) defines the HTTP contract. Regenerate clients after changing the specification.
- [API messages in English](../artifacts/api-server/src/locales/en.ts) and [German](../artifacts/api-server/src/locales/de.ts) share keys and substitutions. The running Personal server still imports the German catalog. Dashboard language selection is separate.
- [Offline review](engineering/OFFLINE-REVIEW.md) describes the evidence available without provider credentials. [Benchmark notes](benchmarks/README.md) distinguish individual runs, rescoring and independent replication.
