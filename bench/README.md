# Prepare a benchmark from a public link

[Open the link picker](https://issahareb.github.io/Lukas_autonom/prepare/) · [Connect a model you control](REVIEW.md)

[Inspect the standalone file](prepare.py) · [Read the offline tests](test_prepare.py) · [Review the published numbers](../docs/benchmarks/README.md)

A L.U.K.A.S. installation gives you a working assistant. Each evaluation also
needs its own task format, permitted tools, timeouts and scoring rules. This
starter recognizes a link, downloads the reviewed source and checks its contents
before it writes them. You can try it without installing the assistant.

**No account, API key, Docker or model required for preparation.** Never send
credentials, private tasks or raw traces to a maintainer. There is no upload
step, hosted solver or registration form.

## Try it in a new private folder

1. Read [prepare.py](prepare.py) and use GitHub's **Download raw file** button
   to save it. Use Python 3.11 or later. No pip packages are needed.
2. Run one of the commands below from that folder. Omit the URL to paste it at
   the prompt. Add `--plan` to check the selected version without network access.
3. Keep the new directory unchanged. `receipt.json` identifies the upstream
   commit, selected file count, byte count and SHA-256 digest. The files are in
   `source/`. Review them before making a separate working copy.
4. To check a previous download offline, run the verification command below.
   A changed, missing or extra file stops the check. A new copy will never
   overwrite an old one.

**macOS or Linux**

```sh
python3 -I -S -B prepare.py https://github.com/sierra-research/tau2-bench
python3 -I -S -B prepare.py --verify lukas-bench-tau2-5ba9e3e56db5
```

**Windows with the Python launcher**

```powershell
py -3 -I -S -B prepare.py https://github.com/sierra-research/tau2-bench
py -3 -I -S -B prepare.py --verify lukas-bench-tau2-5ba9e3e56db5
```

From this repository, use `bench/prepare.py` in place of `prepare.py`. Use an
absolute path with `--out` to select a new folder under an existing private
directory. Keep task copies and results outside source control. The commands
work for preparation. A particular scoring environment can still require Linux.

## Which files will I get?

| Paste this public link | Source prepared | What remains for a scored run |
| --- | --- | --- |
| [Claw-SWE-Bench](https://github.com/TokenRhythm/claw-swe-bench) | [931b74f](https://github.com/TokenRhythm/claw-swe-bench/tree/931b74f86bc3e087167672ddb63f85295025c251), 30 files including both lists of 50 and 300 task IDs | [Coding adapter, official task records, isolated images and evaluator](../artifacts/api-server/bench/swe/claw/README.md) |
| [τ²-Bench](https://github.com/sierra-research/tau2-bench) | [5ba9e3e](https://github.com/sierra-research/tau2-bench/tree/5ba9e3e56db57c5e4114bf7f901291f09b2c5619), 120 files including the domains, policies and user simulator data | Customer simulator, agent and official scoring configuration. [Audit completed exports](../artifacts/api-server/bench/tau2/README.md) |
| [WildClawBench](https://github.com/InternLM/WildClawBench) | [bd4700c](https://github.com/InternLM/WildClawBench/tree/bd4700c05007b7c5bbd56e678bb9f099ac7e9b65), 87 files including task briefs and reference code | [Harbor input snapshot](https://huggingface.co/datasets/internlm/WildClawBench-Harbor/tree/c880033a1bd4023ffe0175bb2983b46719a7e36b), about 15.4 GB before images, plus the agent and judge. [Check input integrity](../artifacts/api-server/bench/wild/README.md) |

The [Claw-SWE website](https://claw-swe-bench.github.io/) and the
[WildClawBench Harbor dataset page](https://huggingface.co/datasets/internlm/WildClawBench-Harbor)
select the corresponding source profile. The latter does **not** silently
fetch 15.4 GB. Repository homepages and `/tree/main` select the versions in
the table. An explicit different revision stops preparation. A moving branch
is unsuitable for a reproducibility record. Record the exact L.U.K.A.S.
commit as well when running a connector.

### Other links

An unknown link stops before any download. To check another **public GitHub**
project, run `python3 -I -S -B prepare.py --inspect https://github.com/OWNER/REPOSITORY`.
This requests its current public file list from GitHub. It can recognize clues
for Harbor, Claw-SWE and τ². A familiar layout does not establish that the
tasks, container or grader are safe. Unsupported projects require a reviewed
profile. No dependency or task code is executed.

### Network and trust

- A link is a selector. Downloads only use `codeload.github.com` for the three
  pinned public ZIPs. Only `--inspect` uses `api.github.com`. GitHub can see
  the project, IP and request. The script does not use a GitHub token. If your
  network needs an authenticated proxy, download the ZIP for the exact
  commit separately and use `--archive /path/to/commit.zip` with the public
  link. Do not edit the digest to make an unexpected archive pass.
- The script does not follow redirects, install packages, read a model
  configuration, invoke a shell or open a task environment. It checks paths,
  member types, limits and a pinned manifest of the selected files before
  writing. The digest covers sorted relative paths, byte counts and per-file
  SHA-256 digests. It ignores zip compression and unselected files. It is not
  a signature or a security audit. An incomplete directory after a disk error
  must pass `--verify` before use.
- Use a private, trusted filesystem. A second process with the same OS rights
  can change files. Check the source of the starter itself against a revision
  you trust. Use an isolated evaluation host with synthetic data. Never mount
  credentials, the Docker socket, scoring materials, other tasks, customer
  records or a production L.U.K.A.S. instance into the solver.
- Do not use any evaluation as a proxy for a previous run with another adapter
  or model. Retain all attempted cases, missing grades, versions, call limits
  and costs. Apply the [independent run protocol](../docs/benchmarks/README.md#independent-run).
  The starter always reports `ready_to_score: false`. Preparation has no score.

## Test the starter

```sh
python3 -I -S -B bench/test_prepare.py
```

These checks use synthetic archives. The [browser checks](check-page.mjs)
exercise the generated page on loopback with Chromium after the repository's
development dependencies and Playwright browser have been installed.
They do not download a benchmark. The static page is generated from the same
source catalogue with [build_page.py](build_page.py).
