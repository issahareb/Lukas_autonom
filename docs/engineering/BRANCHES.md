# Branches – common basis

Standing 17.12.2026Applies to everyone working on the repository (People, Claude, Codex, ChatGPT).

## Rules

- **`main` is the only basis.** New work begins on a fresh branch of `main` And it's coming back by pull request. `git fetch origin && git log -1 origin/main`.
- A branch lives as long as it is given, and after the merge, it is not used.
- Before each PR: `npm run typecheck` (contains SPDX check and UI tests) and `npm run codegen` without diff in the generated folders.

## Open lines with content that is not yet on `main`

| Branch | Content | Next step |
|---|---|---|
| `claude/youthful-feynman-1wpewc` | Clean up (vps/, legacy IDE configuration, Mockup Sandbox, Graph), license AGPL with SPDX check, this comparison | PR to `main` |
| `feat/docker-installer` (PR #91) | Docker image, one-line installer | Version instead of `latest`, tokens do not issue, backup before update, then merge |
| `fix/werkzeug-ergebnisse-aufloesen` (PR #92) | Tool Results: IDs → Names, No Unsolicited Fields (Prompt) | additionally enforce in the tool |
| `feat/modellwahl-dashboard` | Model selection per task in the dashboard | Owners Clarify Stand, Then PR |
| `feature/enterprise-maintenance` | Entra login, controlled backups, Upgrade/Rollback, usage limits | Entra login and backup (`backup.mjs`) are transferred to `services/enterprise`. Open: shared Updates/Rollback over Compose, usage limits, queue. The line has its own scheme (`enterprise_workspace`, `enterprise_changes`) and is not merged as a whole. |
| `feature/enterprise-runtime` | Precursor of `enterprise-maintenance` (included in it) | done with the above line |
| `enterprise-demo` | older demo line on `services/enterprise-demo` (Team adapters, group chats, workflows) | Take over individual parts specifically, archive the rest |

## Old lines

All other branches ()`codex/*`, `fix/*`, `feature/*` until early December 2026 are either by squash in `main` They're not being developed, and if you need something from them, you pick it up on a new branch of the system. `main`.
