# Project context in canonical memory

`project-aliases.ts` reads the project identities from the variable `LUKAS_PROJEKTE` (JSON list with id, title, domain, repository, aliases), each identity connecting the name, domain and repositance to a fixed key. This key remains compatible for existing claims and graph nodes; there is no second project database.

The `project-context.ts` supplement formats the already retrieved memory sources into a limited project view. Open-point questions prioritize tasks and blockers, technical questions the technical sources. Condition, decisions and other sources remain recognizable as stored statements with source type, ID and, where available, observation time. Missing sources mean unknown status, never done work.

The entire context is limited to 6,000 characters, the project part to 3,000. That's character boundaries, not token measurement. The same source doesn't appear again in the rest of the context. The existing retrieval selection, graph database, retention and access control remain in charge; the formatter does not execute any additional database or model calls. Relative projects of a joint owner are not declared a project state for this reason alone.

HTTP(S) project addresses are resolved via the parsed authority. subpages of the known domain belong to the same project. Foreign hosts, user info and different ports are not accepted as project identity. A reference to a foreign URL path with the project name is not an identity document. Fuzzy Matching is still excluded.

Regressions: `check-usage-projects.mjs` checks name, domain, repository, subpages, URL confusion, question-relevant order, source reference, missing state, deduplication, and character boundaries. `check-memory-graph.mjs` checks the connection of both edge directions and external projects. Real productive project completeness is not claimed.
