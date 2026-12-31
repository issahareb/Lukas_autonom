# Installation modules

Personal builds the agent, model selection, budget, approvals, memory, jobs, diagnostics, receipts and emergency stop into the core. Set LUKAS_MODULES=core for that tool set. Omitted or all preserves existing installations. A CSV list adds only those groups to core. Invalid and duplicate names abort startup. Restart after changes. Approval revisions include the module selection.

Tool groups are phone, sms, mail, media, browser, wallet, sandbox, github, trading, web, analytics, social, skills, character, knowledge, workspace, mcp, inbox and development. Service switches are whatsapp, voice, push, campaigns, shadow and publicChat. See src/lib/modules.ts for exact ownership. The older LUKAS_OPTIONAL_TOOLS filter further restricts github and trading. Sensitive profiles restrict execution independently. Use LUKAS_SENSITIVE_PROFILE=none for a new minimal installation. Configure browser services and secrets only in the installations that need them.

Cloud uses its own LUKAS_CLOUD_MODULES list (computer, web, news, keys, push, media), core or all. Jobs and memory remain core. Downloads require computer and web. Stop active computers and background work before disabling their workers. Authentication mail and Apple receipt processing remain independent.

Modules are bundled first-party code. Shared types, host dependencies, storage and some integrations are still statically linked. Configuration is an execution and discovery boundary, not a way to run arbitrary third-party code or secure a machine. Each new handler needs an explicit manifest entry, a literal loader, a policy classification and tests. Never derive an import path from a request.

## Offline validation after authorization

Use an isolated checkout with Node 22.14+, local tsx and StrykerJS core. Clear module variables for baseline tests. No installer, external provider or live secrets are required.

- node --import tsx --test --experimental-test-coverage --test-coverage-lines=100 --test-coverage-functions=100 --test-coverage-branches=100 tests/modules.test.mjs
- node_modules/.bin/stryker run tests/modules.stryker.json

The matrix targets registration and isolation. Include the existing API and Cloud fixture suites for business behavior. Treat surviving mutants and coverage gaps as open work until measured.

## Distribution

Set LUKAS_BUILD_MODULES in the build environment to core or the same comma-separated module names to omit optional handler and router entry points from a Personal distribution. The default all ships the full set in separate ESM chunks. Distribute the entire dist directory. Never copy index.mjs alone. The server validates module names at startup. Runtime selection can narrow the installed set only. Libraries also referenced by core code, including shared browser safety logic, stay in the image. Cloud has its own runtime configuration and packaging.
