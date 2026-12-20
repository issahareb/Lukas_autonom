# Offline behavior reference

From `artifacts/api-server` run `node --test bench/regression/*.test.mjs`, then
`node bench/regression/verify.mjs`. For an optional private JSONL with one row per
attempt, append a **new** file path. Rows contain only identifiers and verdicts.
A null provider request ID means no model was involved.

The reference is the intersection of two identical clean captures (all 181
cases passed both times) on [6247020](https://github.com/issahareb/Lukas_autonom/tree/6247020f5ae409f9c5920da944e8b1308b086168).
The captures matched byte for byte after excluding elapsed milliseconds.
`manifest.json` pins the inputs and Git objects. To reproduce, use a detached
checkout of that revision, install its locked dependencies and copy only this
directory into its bench directory. Run the same verifier there. Fixture changes
need a reviewed migration that also runs the prior fixtures against the candidate.
Do not regenerate expected outcomes from a candidate that failed verification.

The check requires every prior case to pass individually, rejects duplicates, and
guards ranking, contamination, routing and memory query counts separately. The test
process drops provider configuration and blocks non-loopback Node TCP connections.
Run trusted repository code in isolation. This guard is not an OS sandbox.
Use a new process for each replay. SQL, restart and browser checks run separately.

An offline smoke result measures deterministic behavior only. It cannot establish
the quality of generated answers or the absence of dependency advisories. Since
runner 1.1.0, a missing audit is unmeasured and excluded from measured weight.
The dedicated online CI audit remains independent. Only an explicit
`LUKAS_BENCH_AUDIT=1` outside npm offline mode requests a registry report.
