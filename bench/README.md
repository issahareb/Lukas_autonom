# Prepare a benchmark from a public link

[Open the link picker](https://issahareb.github.io/Lukas_autonom/prepare/) · [Connect a model you control](REVIEW.md)

[Inspect the standalone file](prepare.py) · [Read the offline tests](test_prepare.py) · [Review the published numbers](../docs/benchmarks/README.md)

A L.U.K.A.S. installation gives you a working assistant. Each evaluation also
needs its own task format, permitted tools, timeouts and scoring rules. This
starter prepares either a reviewed source package or [plain questions](#bring-a-public-question-file)
from a link. You can try it without installing the assistant.

Share a preset directly. The picker accepts [Claw-SWE](https://issahareb.github.io/Lukas_autonom/prepare/#swe),
[τ²](https://issahareb.github.io/Lukas_autonom/prepare/#tau2) or [WildClaw](https://issahareb.github.io/Lukas_autonom/prepare/#wild).
Only preset IDs enter the page URL. Pasting your own link clears the preset.

**No account, API key, Docker or model required for preparation.** Never send
credentials, private tasks or raw traces to a maintainer. There is no upload
step, hosted solver or registration form.

## Paste a link in the terminal

[Verify the download](REVIEW.md#compare-the-download-before-using-it) before
starting. With Python 3.11 or later, run `python3 -I -S -B prepare.py`
(or `py -3 -I -S -B prepare.py` on Windows). Paste a clean public link at
the prompt. The starter checks its format offline and shows the available
choices. Press Enter at the menu to cancel before any request.

| Link you paste | Choice |
| --- | --- |
| A reviewed benchmark below | Fetch and verify the pinned source |
| A public GitHub project or Hugging Face dataset | Inspect the layout or list possible question files. Choose a file by number to fetch it. |
| A direct link to a supported JSON or JSONL file | Import text questions and confirm the pinned version in the receipt |

An explicit command with a URL and options skips this menu. An unfamiliar
project passed as a command argument still requires an explicit mode.

## Try it in a new private folder

1. Read [prepare.py](prepare.py) and use GitHub's **Download raw file** button
   to save it. Use Python 3.11 or later. No pip packages are needed.
2. Run one of the commands below from that folder. Omit the URL to paste it at
   the prompt. Use `--plan` with a reviewed profile to see its version offline.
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

## Bring a public question file

[Open a JSONL example](https://issahareb.github.io/Lukas_autonom/prepare/#questions) or paste a direct
GitHub **file** link in the picker. This works across repositories. It does not
require a reviewed project profile. Use plain `https://github.com/OWNER/REPO/blob/REF/path/test.jsonl`
or `.json`, with `main`, `master` or a full 40-character lowercase commit as
`REF`. The starter checks public visibility and resolves a branch once before
reading the file from that exact commit. No redirects, authentication or
downloads from URLs inside the file.

For example, to prepare [GSM8K](https://github.com/openai/grade-school-math)
in a fresh directory, use Python 3.11+ (on Windows replace `python3` with `py -3`).

```sh
python3 -I -S -B prepare.py --questions https://github.com/openai/grade-school-math/blob/master/grade_school_math/data/test.jsonl --out math
```

Keep the printed **receipt SHA-256** separately. The local `receipt.json`
records the pinned source link, original byte digest, question digest and row
count. The only other output, `questions.jsonl`, contains just `id` and `prompt`.
The original file may contain answer fields. The starter parses these bytes
locally, excludes separate reference fields from its output and never sends
the file to a model. It cannot detect answers or instructions embedded in the
question text. Treat that text as untrusted. Check the upstream terms and
benchmark policy before using it.

Replace `RECEIPT_SHA256` with your saved value for these offline commands.

```sh
python3 -I -S -B prepare.py --check-questions math --receipt RECEIPT_SHA256
python3 -I -S -B prepare.py --check-questions math --receipt RECEIPT_SHA256 --row 1
```

The first command verifies the **entire** local set. The second does the same
and emits exactly two JSON lines for [the optional adapter](REVIEW.md#3-exchange-one-json-object-per-line).
The first line has a fixed policy and no tools. The second contains one user
message. A selected row is one-based. No model is started. Only pass the
lines to a model you have chosen after inspecting the text. A text export
does not reproduce any project's grader, system prompt or official score.

### Supported data

- UTF-8 JSON Lines, one object per line, or a JSON array, optionally under
  `questions` or `tasks`. Up to 8 MiB, 10,000 rows and 64 KiB of text per row.
- Each object has one nonempty string named `question`, `instruction` or
  `prompt`. Optional `id`, `task_id` or `instance_id` must be a short,
  distinct label or a safe non-negative integer. Missing IDs become
  `row-1`, `row-2` and so on. Order is preserved.
- Any invalid row, duplicate key, duplicate ID or ambiguous field stops the
  import. No silent skipping or partial score. Chat histories, rich media,
  complex tools, private repositories and custom execution environments
  need their own integration. Never place secrets in a link.

## Have a project link but no file path?

[Try the repository picker](https://issahareb.github.io/Lukas_autonom/prepare/#project)
with the open GSM8K repository. Paste another public GitHub repository homepage
and choose **Find question files** to build the equivalent command locally.

```sh
python3 -I -S -B prepare.py --pick-questions https://github.com/openai/grade-school-math
```

The starter confirms public visibility, resolves the default branch once and
lists up to 64 likely JSON or JSONL files from that revision. This list uses
file names and sizes only. It can miss relevant data or include unrelated
files. For example, `test.jsonl` and `test_socratic.jsonl` are different
splits or formats. Check the submission instructions and terms before
selecting one. Press Enter to cancel. A number chooses exactly one file,
even when only one is listed. The import uses the same content checks as
a [direct file](#supported-data). Changing the default branch during selection
cannot change the pinned download.

Large or incomplete listings and unusual names fall back to a manual choice
of a direct link. No installation, model call, solver, grader, environment or
upstream script is started. Use **Inspect layout** to request only project
metadata without showing any path names.

## Public Hugging Face datasets

[Try the IFEval example](https://issahareb.github.io/Lukas_autonom/prepare/#ifeval)
or paste a public dataset homepage such as
[google/IFEval](https://huggingface.co/datasets/google/IFEval) and choose
**Find question files**. A file link takes the form
`https://huggingface.co/datasets/OWNER/DATASET/blob/REF/path/test.jsonl`.
Use `main` or a full 40-character lowercase commit for `REF`. Use the same
`--questions`, `--check-questions` and `--receipt` options as for GitHub.

The following commands show alternatives. Run them in a fresh directory
with a copy of the starter. The first only inspects public metadata. The
second offers a choice at the current revision. The last prepares the
pinned example directly.

```sh
python3 -I -S -B prepare.py --inspect https://huggingface.co/datasets/google/IFEval
python3 -I -S -B prepare.py --pick-questions https://huggingface.co/datasets/google/IFEval --out selected
python3 -I -S -B prepare.py --questions https://huggingface.co/datasets/google/IFEval/blob/966cd89545d6b6acfd7638bc708b98261ca58e84/ifeval_input_data.jsonl --out pinned
```

At this revision the [original file](https://huggingface.co/datasets/google/IFEval/blob/966cd89545d6b6acfd7638bc708b98261ca58e84/ifeval_input_data.jsonl)
has 541 rows and SHA-256
`6a85310ca8ce15eff755aa08a3a4ff931c7e273e7515ebb3c492ea85fd8288f2`.
Use the separate receipt hash printed by the command for offline checks.
This is a **prompt preview**. IDs are local row numbers. The export excludes
the original `key`, constraint IDs and checker arguments. Use the original
records and evaluator for a scored run. Check the dataset's terms first.

Only small public JSON or JSONL files stored directly on the Hub are
supported. The starter checks the dataset identity, public access, revision,
file metadata, byte count and row format. It refuses gated or disabled
datasets, LFS, Xet, redirects, Parquet, archives and viewer URLs.
It ignores Hugging Face tokens and never installs a dataset loader. The
WildClawBench Harbor homepage still selects the reviewed WildClaw profile.

## Other links

An unknown link by itself stops before any download. To inspect the layout of
another public GitHub project, run `python3 -I -S -B prepare.py --inspect https://github.com/OWNER/REPOSITORY`.
This requests its current public file list from GitHub. It can recognize clues
for Harbor, Claw-SWE and τ². A familiar layout does not establish that the
tasks, container or grader are safe. Unsupported projects require a reviewed
profile. No dependency or task code is executed.

### Network and trust

- The three source profiles use `codeload.github.com` for their pinned public
  archives. Inspection and question imports use `api.github.com` for GitHub
  projects or `huggingface.co` for public datasets. The selected host sees
  the project, file path and IP address. No access token is needed.
  If your network needs an authenticated proxy, download the ZIP for the exact
  commit separately and use `--archive /path/to/commit.zip` with the public
  project link. This workaround only covers reviewed projects.
  Do not edit the digest to make an unexpected archive pass.
- The script does not follow redirects, install packages, read a model
  configuration, invoke a shell or open a task environment. For project archives it checks paths,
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

These checks use synthetic archives and question records. The [browser checks](check-page.mjs)
exercise the generated page on loopback with Chromium after the repository's
development dependencies and Playwright browser have been installed.
They do not download a benchmark. The static page is generated from the same
source catalogue with [build_page.py](build_page.py).
