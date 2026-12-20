# Architectural comparison of 16.12.2026

Sources are the linked project statuses and their documentation. No competing runtime ran on this server. Latency, load, costs, success rates and client protection are not directly comparable. The [published PawBench scores](PAWBENCH.md) came from the submitters. The following architectural decisions are independent implementations. No foreign source code has been adopted.

## Hermes agent

[Revision f40cda1, MIT](https://github.com/NousResearch/hermes-agent/tree/f40cda1702fdb63bb2cbd82ec4744b5778a7d0eb) · [Kontextsteuerung](https://github.com/NousResearch/hermes-agent/blob/f40cda1702fdb63bb2cbd82ec4744b5778a7d0eb/agent/context_compressor_durable.py) · [Memory](https://hermesagent.com/docs/user-guide/features/memory)

Hermes keeps curated user and agent facts as a stable session context and searches older sessions by full text. Skills load reusable procedures as needed. Locks protect manually maintained variants. Schedules and various terminal environments support longer work, context control persists in error sequences and compression waiting times, and restarting does not immediately have to repeat previously unsuccessful compression.

For L.U.K.A.S., the separation of proven facts, procedures and ongoing actions is particularly relevant. The new Enterprise Revision deactivates changes until review and supports withdrawal. For long orders, unclear actions remain in the recovery context. Persistent waiting times for provider errors and a comparison of the result quality with and without skill remain open. A terminal sandbox alone does not occupy any company boundaries.

## OpenClaw

[Revision e75bc5d, MIT](https://github.com/openclaw/openclaw/tree/e75bc5deaf859fb436ba5b396aed8bf25ff63547) · [Hybridranking](https://github.com/openclaw/openclaw/blob/e75bc5deaf859fb436ba5b396aed8bf25ff63547/extensions/memory-core/src/memory/hybrid.ts) · [Agentenschleife](https://docs.openclaw.ai/concepts/agent-loop) · [Sandbox](https://docs.openclaw.ai/gateway/sandboxing)

OpenClaw coordinates sessions, model calls and tool events via a gateway, and separates the sandbox and tool policy to allow for different execution locations for explicit rights. The combination of keyword and vector search supports time weighting and optionally a diversified selection via MMR. This is interesting for many similar hits. The index and the additional evaluation generate effort, the benefit of which is open to our data.

L.U.K.A.S. Personal already combines several rankings via RRF. Next, duplicate share, hits from different sources and correct abstention are to be measured separately. Enterprise checks access before searching. In the benchmark, the file directory and explicit tool list limit the executable actions, and a visible list of the tools actually available per session is missing. In the case of repetition and compression, recovery from external side effects shall be considered separately.

## QwenPaw

[Stand aa92164, Apache 2.0](https://github.com/agentscope-ai/QwenPaw/tree/aa921642195fb41c0db6eede32a649b5be76e49e) · [Wiederherstellung](https://github.com/agentscope-ai/QwenPaw/blob/aa921642195fb41c0db6eede32a649b5be76e49e/src/qwenpaw/checkpoints/restore.py) · [Konsole](https://github.com/agentscope-ai/QwenPaw/blob/aa921642195fb41c0db6eede32a649b5be76e49e/website/public/docs/console.en.md)

QwenPaw connects running context, history and ReMe. Workspace, schedules, approvals, skill checking, tool and file rules, and MCP and ACP provide separate control points. Recovery pauses competing work, limits the paths affected and has a way back in the event of errors. Multi-user management in the hub does not yet provide evidence of shared databases.

For L.U.K.A.S., blocks against competing recovery, audit-related withdrawal and separate progress data have already been practically tested. A complete workspace rollback including ongoing jobs is missing. In the case of external systems, supporting documents must be cross-checked before re-shipment or other writing operations.

## Comparison of actual execution paths

| Capability | Staff | Enterprise | PawBench |
| --- | --- | --- | --- |
| Control system | runLukasTurn, dynamic tools | own enterprise-runtime with a common loop | runLukasTurn with fixed profile |
| Planning and correction | Work loop, progress journal | Workflow Worker, Duplicate Control, Adaptive Search, Separate Examination | Loop actively, own system prompt, no permanent order journal |
| Tools | Product dependent registry | Allowed sources and connectors | list_dir, read_file, write_file For text |
| Knowledge and learning | Hybrid search, skills and experience data | Authorized documents and personal skills | no productive retrieval, no transfer of learned procedures |
| Costs and context | Token and time control, older results condensed | own usage control and limited source output | local model route, no shared paid route |
| Resumption of restitution | Persistent steps, unclear actions visible | Own workflow and revision data | Checkpoints for input, local agent results and automatic evaluation |

Common code does not guarantee equivalent planning; an effective next measurement would be the same multi-step order with identical permitted sources, identical model route and separate test data in all three paths. The success condition must check the content of the resulting file or database change, and no reliable proof of a unique selling point or a performance advantage.
