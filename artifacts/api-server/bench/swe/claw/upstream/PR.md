# Add `lukas` claw (L.U.K.A.S.)

Text for the pull request against claw-swe-bench. Apply the changes with
`bash pr.sh /path/to/claw-swe-bench`, then open the PR with the body below.

---

**Title:** Add `lukas` claw (L.U.K.A.S.) with `--reasoning_effort` passthrough

## What this adds

- `claw_swebench/claws/lukas.py`: adapter for [L.U.K.A.S.](https://github.com/issahareb/Lukas_autonom),
  registered in `claws/__init__.py`, with `CLAW_DEFAULTS["lukas"]` set to the
  leaderboard budget (`deepseek/deepseek-v4.1-flash`, 3600 s, 300 turns).
- `lukas/setup.sh`: fetches Lukas from its own repository at `LUKAS_REF` and
  builds the agent bundle `lukas/lukas-coder.mjs` (git, Node.js >= 20, npm).
  Lukas is AGPL-3.0, so nothing of it is vendored here; the build output and
  the source checkout are gitignored, and the built commit is recorded in
  `lukas/lukas-coder.commit`.
- `--reasoning_effort` now reaches `lukas` as well as `dsh`
  (`get_adapter`: `name in ("dsh", "lukas")`). With `xhigh`, every model call
  uses that effort, as the leaderboard claws were configured. Without it Lukas
  sends none and raises it to `high` only after failed rounds.
- `tests/test_lukas_adapter.py`: offline tests (registration, defaults, effort
  passthrough, model/env mapping, missing-bundle message). No network, no Docker.
- README: claws table, install/config notes, `--claw` and `--reasoning_effort`.

Nothing else changes: prompt template, patch collection and evaluation are
untouched, and no other claw behaves differently.

## How it runs

The agent loop runs on the host as one Node process; its tools (`bash`,
file reads/edits, search) run inside the SWE-bench container via
`docker exec`. The model is called from the host with the same
`OPENROUTER_BASE_URL` / `OPENROUTER_API_KEY` the other adapters use, so the
task container itself needs no network: with `SWE_NETWORK_WHITELIST=off` it is
started with `--network none`. The default prompt is passed through unchanged.
Lukas blocks edits to test files and refuses to finish without a change and a
test run after the last change.

```bash
bash lukas/setup.sh                      # once; LUKAS_REF=<commit> to pin
export OPENROUTER_API_KEY=... OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
python3 run_infer.py --claw lukas --dataset multilingual \
  --run_id lukas-multi-1 --instance_file config/multilingual_300_instances.txt \
  --timeout 3600 --reasoning_effort xhigh
```

## Context budget (re #1 / #2)

Lukas starts every instance with a cap of 400,000 characters for the whole
request, system prompt included (roughly 100k-130k tokens), and replaces
older tool outputs with short references the agent can read back
(`lies_ergebnis`). The window grows only when the instance shows it needs
more: 2x, then 4x (1.6M characters, about 400k-530k tokens), at most one step
per 5 turns, triggered by a shortened output being read back, the cap cutting
old turns, two failed rounds in a row, or turn 40/80. The next instance starts
small again. `result.json` records the level reached and why;
`LUKAS_SWE_KONTEXT=fest` pins level 0. Output is capped at 32,768 tokens per
call (`LUKAS_SWE_MAX_OUTPUT`). Even at the top level this stays below the
configured budget of Hermes (1,048,576 tokens). The 289/350 run below used the
fixed 400,000-character window, before this mechanism existed. If #2 lands, a
`lukas` reader can report these values; happy to add it there.

## Unofficial result (one run, our own hardware)

One run over all 350 instances with `deepseek/deepseek-v4.1-flash`, 3600 s and
300 turns, without a fixed reasoning effort: 289/350 resolved (82.6 %),
$21.77 by the paper's cost formula, $0.062 per instance. 16 instances were
retried after infrastructure failures (documented per instance). This is a
single run, not the mean of three, and the detailed per-instance reports were
lost with the machine. We'd be glad if you ran it yourselves, with
`--reasoning_effort xhigh` for parity with the other claws, and placed it only
on that basis. Full write-up:
https://github.com/issahareb/Lukas_autonom/blob/main/artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md

## Licence

The adapter (`lukas.py`), `lukas/setup.sh` and the test are contributed
under this repository's MIT licence. Lukas itself stays AGPL-3.0 in its own
repository and is only fetched and built by `setup.sh`.

## Checked

- Applied to current `main` (931b74f): `python -m unittest discover -s tests`,
  18 tests OK (7 new).
- `run_infer.py --help` lists `lukas`.
- `lukas/setup.sh` from a fresh checkout: builds in about 30 s; a second run is
  idempotent and produces the same bundle hash.
