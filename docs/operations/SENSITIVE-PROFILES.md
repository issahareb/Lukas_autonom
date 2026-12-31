# Personal deployment profiles

The first-run installer writes LUKAS_SENSITIVE_PROFILE=none when creating
lukas.env. Existing files are preserved. An absent key retains the prior
behavior for upgrades and direct source launches. Set it explicitly on all
replicas before enabling a hosted pilot. Invalid values stop initialization.
Drain existing work, restart together and review pending grants after a change.

| Value | Enabled in addition to ordinary reads |
|---|---|
| none | No built-in shell, interactive browsing or wallet |
| sandbox | Isolated Docker or Railway command backend only |
| browser | Interactive sessions on the dedicated browser service with fresh namespace |
| wallet | Wallet management without passing stored values to browser operations |

Explicit profiles disable direct host commands, browser-over-SSH fallback,
session credential forwarding and browser wallet insertion. The publicRead
form of browser_do remains a disposable public read. No profile grants consent.
Separate read-only browser rendering, media processing and third-party MCP
services have their own permissions. Do not configure equivalent external
tools on a restricted installation.

These are application controls. Wallet code still runs in the API process.
For an independent trust boundary use separate installations with distinct
databases, encryption keys, identities, networks and browser storage. Never
mount a Docker socket or share SSH keys with a browser or wallet installation.
A dedicated vault service and an independent deployment review remain open.

Before rollout run the installer tests and the local profile matrix via
node --import tsx artifacts/api-server/bench/regression/sensitive-profile.mjs.
Exercise both direct and discovered calls on isolated copies, including old
approvals and existing browser sessions. To withdraw access select none and
rotate the deployment policy revision. Do not remove the key as a kill switch.
