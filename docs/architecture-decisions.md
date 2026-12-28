# Architectural decisions

[Original German decision record](architecture-decisions.de.md) · [Current architecture](ARCHITECTURE.md) · [Security model](SECURITY-MODEL.md)

The original record compared the implementation with the August 2026 design. It describes a specific operator's server and some historical defaults. Use the [operating guide](operations/README.md) to configure a new installation.

## Separate the application from the trading system

Personal can display trading information without managing the trading process. Keep trading credentials out of the web application and development sandbox. Access to an execution host may reach services beyond the application's database. Granting host access changes that boundary.

## Centralize authorization

The model can propose a tool request. The executor checks it against [policy.ts](../artifacts/api-server/src/lib/policy.ts) before the tool uses credentials. Read operations generally start at R0 and internal operations at R1. External or critical actions at R2 and R3 require authorization. These are starting points. The tool, target, backend and recent external content can change the decision.

- `execute_command` uses the selected backend. Docker can isolate an ephemeral workspace. Direct SSH or local execution gives the command access to its host.
- `LUKAS_DIRECT_SSH_COMMANDS=false` disables the built-in direct SSH command tools while keeping Docker management available. `LUKAS_HOST_EXECUTOR_ENABLED` controls local host access through `nsenter`. R3 applies to all direct host commands, even under a legacy opt-out. Direct SSH commands require explicit opt-in.
- Model-initiated calls and scheduled callbacks require approval tied to the exact request at R2. The destination policy still applies.
- A public visitor receives a restricted context. Public entry points must enforce tool and memory boundaries in code. The policy cannot rely on the model recognizing the owner by name.

## Prefer an isolated execution environment

Use a dedicated execution host when possible. Keep production credentials, host mounts and the Docker socket out of the worker. Treat network access as an independent permission. Inspect commands, image sources and privileges before installing software.

## Integrate other agents incrementally

The design considered installing Hermes Agent on a separate server. Such an installation requires review of host access, dependencies, storage and credentials. A proposal does not demonstrate that a second agent has been installed or that its actions inherit Lukas's permissions. Define a narrow service interface before handing an external agent operational control.

## Verify recovery and audit coverage

The original notes called for resumable work, correlated records of tool calls, protection against requests to internal network addresses and explicit interfaces for remote services. The repository now includes [run recovery](../artifacts/api-server/src/lib/run-recovery.ts), [an action ledger](../artifacts/api-server/src/lib/action-ledger.ts) and [network checks](../artifacts/api-server/src/lib/network-guard.ts). Review each execution path before relying on those mechanisms for a new integration. Test interruption immediately before and after a service commits an action. Reconcile ambiguous outcomes with the service before retrying.
