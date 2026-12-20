# Project context in canonical memory

Give each project one stable ID. A change to this ID creates a different identity for claims and graph nodes. Keep the ID unchanged when a project changes its name. For example, set the following environment variable and restart the application.

```dotenv
LUKAS_PROJECTS='[{"id":"beacon","title":"Beacon","domain":"beacon.example","repository":"team/beacon","aliases":["Beacon","Lighthouse","beacon.example","team/beacon"]}]'
```

[Project configuration](../artifacts/api-server/src/lib/project-aliases.ts) loads a JSON array with up to 50 projects and 40 explicit aliases per project. Choose a unique lowercase ID and include any name you want recognized in ordinary text in `aliases`. The ID and `project:<id>` are included automatically. The title is used for display. Review aliases before enabling them. Avoid ambiguous names and collisions between projects.

A nonempty `LUKAS_PROJECTS` takes precedence over the existing `LUKAS_PROJEKTE`. An explicit empty list or invalid JSON disables recognition. Leaving the new variable blank preserves the previous setting. The older field `titel` remains supported when `title` is missing.

## How matching works

- HTTP(S) addresses are resolved against the configured domain or the specified GitHub repository. A path on an unrelated host, credentials in a URL or an unexpected port cannot establish a match.
- A two-word query such as “Beacon appointment” can now match “Lighthouse appointment” when both names identify one reviewed project. The exact requested property must occur in the same clause. This extra match is unavailable if the name is ambiguous or the record names multiple projects.
- A project alias never substitutes for an explicit pull request, issue or record identifier. Project recognition grants no permissions. The normal retrieval, source freshness and access checks still apply.

## What appears in the answer

[Project context](../artifacts/api-server/src/lib/project-context.ts) arranges the sources already selected by memory retrieval. Questions about outstanding work prioritize tasks and blockers. Technical questions prioritize technical sources. Each statement retains its source type, ID and observation time when available. Missing evidence leaves the status unknown. Sharing an owner alone does not establish a project relationship.

The entire context is limited to 6,000 characters, including up to 3,000 for the project section. A source already used there is omitted from the remainder. The formatter makes no extra database or model requests.

## Local checks

From the repository root with dependencies installed, run

```sh
cd artifacts/api-server
node --test bench/regression/project-query.test.mjs bench/regression/query-context.test.mjs
node scripts/check-usage-projects.mjs
node scripts/check-memory-graph.mjs
```

These fixtures cover matching, separation, URL handling, ranking, source references, unknown status, deduplication and length limits. They cannot establish that the project list of an individual installation is complete.
