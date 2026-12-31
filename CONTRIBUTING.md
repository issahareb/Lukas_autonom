# Contributing to L.U.K.A.S.

Check the [license boundary](DISTRIBUTION.md#choosing-the-right-package)
before contributing. Original contributions to `lib/lukas-core` use Apache-2.0.
The application defaults to AGPL-3.0-only. Keep third-party terms intact.
Do not copy AGPL-only code into Core. Review new portable entry points and
dependencies explicitly in `scripts/pack-core.mjs`.

Use English for new source names, comments and technical documentation.
Import the English binding directly. The [glossary](docs/GLOSSARY.md) maps
older names to the same functions, types and data tables. Keep translated
interface text, saved field names and compatibility exports intact.
[Deutschsprachiger Einstieg](docs/engineering/OFFLINE-REVIEW.de.md).

## First local check

Use a fresh checkout, Node.js 22, npm 10 or later, Bash and Python 3.11.
Run these commands at the repository root. Dependency installation needs
registry access unless your cache is complete. These checks use synthetic
data and require no model key, production database or external account.

```bash
npm ci --no-audit --no-fund
npm run typecheck:libs
node_modules/.bin/tsc -p artifacts/api-server/tsconfig.json --noEmit
npm run typecheck -w @workspace/lukas-ui
node --test scripts/module-exports.test.mjs
node scripts/i18n-inventory.mjs --check > /tmp/lukas-languages.json
node services/enterprise/language.test.mjs
python3 -B scripts/test_installer.py
```

For application setup see the [README](README.md#running-it).
For testing a task or permission flow in isolation, use the
[offline guide](docs/engineering/OFFLINE-REVIEW.md).

## Where a change belongs

| Change | Entry point | Focused check |
|---|---|---|
| Dashboard, navigation and accessibility | [React source](artifacts/lukas-ui/src) | `npm run test -w @workspace/lukas-ui` |
| Consent and tool permissions | [Policy](artifacts/api-server/src/lib/policy.ts) | Run `node scripts/check-policy-consistency.mjs` and `node scripts/check-consent.mjs` from `artifacts/api-server` |
| Follow-up questions | [Dialog](artifacts/lukas-ui/src/components/clarification.tsx) and [conversation scope](artifacts/api-server/src/lib/ask-operator.ts) | Run `node scripts/check-ask-operator.mjs` from `artifacts/api-server` |
| Shared model, context and memory logic | [Shared core](lib/lukas-core/src) | `npm run test:offline-core -w @workspace/api-server` uses loopback sockets |
| Development workspaces | [Worker, Railway adapter and guest](lib/lukas-core/src/development) | [Local browser and database tests](docs/engineering/RAILWAY-DEVELOPMENT.md#offline-verification) with simulated cloud services |
| API contract | [OpenAPI](lib/api-spec/openapi.yaml) | `npm run codegen` and review the generated changes |
| Enterprise accounts and data separation | [Service](services/enterprise/server.mjs) | [Disposable PostgreSQL procedure](docs/engineering/INDEPENDENT-REVIEW.md) |
| Installer | [Shell script](install.sh) | `bash -n install.sh` and `python3 -B scripts/test_installer.py` |
| Coding benchmark adapter | [Five-step guide](artifacts/api-server/bench/swe/claw/README.md) | Run the three `test_*.py` files in the adapter directory with Python. They use local fixtures. |

## Translation changes

Update [README.md](README.md) and [README.de.md](README.de.md) together.
The [English](docs/operations/README.md) and [German](docs/operations/README.de.md)
operating guides follow the same rule. Keep matching sections, paragraphs,
commands, values and links in the same order. Localize the wording and number
format. Match the destination section when translating an anchor.

Run `python3 -I -S -B scripts/check_docs.py` from the repository root.
This is the same offline check used in CI. It checks structure, local links,
result labels and selected figures against [published records](docs/benchmarks/README.md).
If you rename a table row or column, update the label pair in `scripts/check_docs.py`.
It cannot assess translation quality, external link availability or the
independence of a study. Read both versions before merging. For a new result
include its denominator, protocol, evidence location and limitations in both.

Use `useT()` from [the dashboard language context](artifacts/lukas-ui/src/lib/i18n.tsx)
in components. Add the German source label and English translation to
[the dictionary](artifacts/lukas-ui/src/lib/i18n-en.ts). Keep placeholder
names identical. Use the context's locale for numbers, dates and relative time.
Translate a whole sentence so word order can vary between languages.

For a new English API error, add its mapping in
[api-message.ts](artifacts/lukas-ui/src/lib/api-message.ts). Keep HTTP status,
payload structure and error codes stable. For Enterprise, add labels to
[language.js](services/enterprise/language.js) and use `uiText` when rendering
dynamic interface labels. Keep names, task responses, logs, documents and
private user input intact. Test both languages, automatic selection and a
change made with an unsent draft. Include keyboard and screen-reader labels.

## Evidence and reviews

Show the original symptom and the result of a regression test. In the pull
request, list the checked revision, OS, runtimes, commands, results, excluded
cases and any deployment settings that change. For UI changes include the
language, viewport and steps to reproduce. Test narrow screens as well as a
desktop width. Review the diff for unrelated edits, credentials and personal
data. Keep license notices and attribution. Run `git diff --check` and
`node scripts/check-spdx.mjs` after staging new files.

Use a separate, explicitly budgeted environment for paid evaluations. Preserve
each first attempt, interruption and retry. The seven in-repository Python
tasks are a smoke test with visible solutions. The [adapter guide](artifacts/api-server/bench/swe/claw/README.md)
explains a fixed-effort comparison and private evidence retention.

Report sensitive issues using [SECURITY.md](SECURITY.md). For an independent
assessment, record who controlled the environment and who reviewed the
results. A successful CI run alone does not establish a security audit.

## Keep reviews independent

Prefer one behavior and one rollback path per pull request. Split mechanical
renames, generated changes and independent features before review. Include
a short reading order for changes spanning multiple modules. Large migrations
can stay together when separating them would break an invariant.

For authorization, billing, identity, migration and release changes, the
proposed [1.0 process](docs/engineering/STABLE-REVIEW.md) calls for a second
human to review the candidate. A reviewer should describe an expected
failure path in their own words, inspect the relevant code, and identify
how to withdraw the change. Automated advice is supplementary. Revisit
approval when the relevant code or deployment configuration changes.
