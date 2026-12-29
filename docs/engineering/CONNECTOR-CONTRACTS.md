# Connector permissions and migration

The operator selects services and permissions. A model can request an action
inside the current grant. A discovered tool, a display preference and an
approved action are three separate things.

## Personal

1. Apply the [scope migration](../../lib/db/migrations/0031_connector_scope.sql)
   with the other database migrations. Back up the database first. Update all
   workers before enabling tools. Old workers do not enforce the new fields.
2. Open **MCP**. Connect the service and review its address, tool definitions
   and risk tier. New remote registrations start with zero tool grants.
3. Check **Allow access** only for tools that this installation needs. The
   separate picker controls which tools are easiest for the model to find.
   It cannot grant access. A stale change receives HTTP 409. Reload and review.
4. On an R2 connection the grant can mark single tools as `direct`. Lukas may
   then use them without a question. Only tools that read can be marked. The
   vendor has to declare this with `readOnlyHint`, and a name with a verb such as
   delete, send or update is refused even then. For a catalog without any
   declaration only names that begin with get, list, search, read, fetch or find
   count. The choice is part of the pinned definition. It ends when the tool
   changes or the vendor withdraws the declaration, and it has no effect on R3.
   The declaration is a claim by the vendor and cannot enforce its behavior.
   The [plugin page](../../artifacts/lukas-ui/PLUGINS.md) sets it for you.
5. To withdraw a grant, uncheck it, revoke all tool permissions or disable the
   connection. Review pending approvals before allowing a changed tool again.

A legacy Personal row with a null contract keeps its **stored** catalog until
the first refresh or edit. Review this catalog on upgrade. Refresh pins the
previous definitions before replacing the catalog. An additional tool or a
changed name, description or input schema needs another grant. Access reviews
bind the server ID, route, tool definition, generation and risk tier.
Reconnecting or changing permissions can invalidate pending approvals. A
connector can change its backend without changing its published schema.
Grant only services whose actual behavior and billing you have reviewed.

| `LUKAS_MCP_ACCESS` | Personal connection policy |
| --- | --- |
| `standard` or unset | HTTPS, plus HTTP on loopback. Supports OAuth and legacy SSE fallback on transport mismatch. |
| `local` | Numeric loopback only (`127.0.0.1` or `[::1]`). Streamable HTTP, no OAuth or external discovery. |
| `off` or unrecognized | Block MCP discovery and calls. Existing grants remain stored. |

This setting controls Personal MCP only. It cannot stop a loopback service
from forwarding data. For local processing also isolate the network and
review model routes, browser, shell, phone, messaging and media services.
Restart all workers after changing environment settings. The
[isolated workspace](ISOLATED-WORKSPACE.md) imposes an additional boundary
on registration and data access. Its four predefined tools remain available
on its designated bridge when MCP is enabled.

## Enterprise

Enterprise uses separate, named [operations](../../services/enterprise/connector-contract.mjs).
The internal MCP document search requires both document and MCP grants.
External MCP search is optional. Set `ENTERPRISE_ENABLED_PLUGINS` to a
comma-separated list of allowed external plugins, or `none` to disable them.
Owner keys and model routes are separate settings.

An example entry for `ENTERPRISE_MCP_SERVERS` follows. Use an operator-
controlled HTTPS destination and a least-privilege token with read-only scope.

```json
[{"version":1,"name":"Catalog","url":"https://catalog.example.org/mcp","tool":"lookup","argument":"query"}]
```

Omitting `version` selects v1. The endpoint must have no URL credentials, query
or fragment. Ambiguous names, unknown fields, unsupported versions and tools
without a read-only annotation are ineligible. A server annotation is a
declaration. It cannot enforce server behavior. Require a read-only backend
account and network restrictions.

**Upgrade external MCP connections once.** A stored token without an endpoint
binding cannot be sent. Disconnect or reconnect it from the Plugins page.
A new connection binds the registration and the verified tool definition.
Changing the destination or approved operation requires a new enrollment.
If the remote schema changes, the next check or search stops before submitting
the search text. Verify the change and reconnect. Internal document search
uses no such token. If an obsolete stored connection occupies the MCP slot,
disconnect it to use internal search again.

| Operation | Access and evidence | Cost and recovery |
| --- | --- | --- |
| Knowledge and internal MCP | Authorized documents and per-user references | Local retrieval. Review model processing separately. |
| External MCP, mail, Graph, Fathom and ClickUp reads | Operator or user registration, bounded results and source references | Service terms apply. Drop stale results after revocation. |
| ClickUp task | Proposer approves a specific list and payload. Handoff checks the current user and policy again. A receipt binds the returned ID to the intent and attempt. | External service. Review uncertain delivery in ClickUp before any retry. |
| Personal MCP actions | Tool-specific policy, grant version and applicable approval. [Orders](ACTION-EVIDENCE.md) have an additional receipt protocol. | Provider-specific. A successful transport cannot prove arbitrary external effects. |

Revocation cannot recall data already transmitted. An outstanding network
operation can outlive a permission change. Model spending limits do not
provide a price cap on third-party connector fees. Use provider caps or
disable chargeable services.

## Reproduce the checks

Use a disposable local PostgreSQL administrator URL ending in `/postgres`
in `ADMIN_DATABASE_URL` and the repository's installed dependencies. The
storage and permission tests create and drop their own test databases. All
remote interactions are fixtures. No provider credentials are needed.

```sh
node services/enterprise/build.mjs
node services/enterprise/connector-contract.test.mjs
node services/enterprise/connector-contract.test.mjs --local
node artifacts/api-server/bench/regression/connector-storage.mjs
node artifacts/api-server/bench/regression/connector-permissions.mjs
```

See also the [Enterprise operations guide](../../services/enterprise/README.md)
and [Personal connector implementation](../../artifacts/api-server/src/lib/mcp-contract.ts).
