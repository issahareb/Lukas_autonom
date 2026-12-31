# Optional Personal adapters

Set LUKAS_OPTIONAL_TOOLS in lukas.env and restart all replicas together.
Use none for a minimal installation, github or trading for one adapter,
or github,trading for both. Omitting the variable preserves existing behavior.
Unknown, empty and duplicate entries stop initialization. No chat request
or uploaded file can register code. Run the parser cases with Node and tsx.

The tool catalogue, discovery and dispatcher share an allowlist. GitHub tool
handlers and trading queries load on demand. Disabling trading also removes
its dashboard routes and prevents background reflection from reading trades.
Disabling the GitHub tool group leaves the operator's separate proposal
review routes and independent MCP servers alone. Revoke those credentials
separately where necessary. Drain work and rotate LUKAS_POLICY_REVISION when
changing adapters to retire pending approvals.

Keep product-specific adapters outside the shared library. Add new groups
with explicit names and fixed imports. The model never chooses a module path.
