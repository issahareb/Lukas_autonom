# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Check the two introductions against each other and the public evidence offline."""

import argparse
import csv
import hashlib
from decimal import Decimal
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
BENCH = ROOT / "docs/benchmarks"
CLAW = BENCH / "claw-swe-xhigh-2026-12-19"
WILD = BENCH / "wildclaw-glm5-2026-12-20"
WILD3 = BENCH / "wildclaw-glm5-2026-12-21"
TAU = BENCH / "tau2-2026-12-21"
KNOWN = BENCH / "grok-4.7"
DYNAMIC = BENCH / "grok-4.7-dynamic"
SOAK = ROOT / "docs/engineering/six-hour-checks"

LINK = re.compile(r"\[([^\]\n]*)\]\(([^)\s]+)\)")
HEADING = re.compile(r"^(#{1,6}) (.+)$", re.M)
NUMBER = re.compile(r"(?<!\w)\d+(?:[.,]\d+)*(?:/\d+)?(?:[ \u00a0]?%)?")
HISTORY = ROOT / "artifacts/api-server/bench/swe/claw/results"
GUIDES = (
    *HISTORY.glob("*.md"), ROOT / "docs/engineering/BUSINESS-PILOT.md",
    ROOT / "artifacts/api-server/bench/paired/README.md",
    ROOT / "CONTRIBUTING.md", ROOT / "docs/README.md",
    ROOT / "artifacts/api-server/bench/swe/claw/README.md",
    BENCH / "README.md", BENCH / "REVIEW-RECORD.md", ROOT / "docs/benchmark-costs.md",
    CLAW / "README.md", WILD / "README.md", KNOWN / "README.md", KNOWN / "README.de.md",
    DYNAMIC / "README.md", SOAK / "README.md", WILD3 / "README.md", TAU / "README.md",
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def numbers(text, german=False):
    """Match localized amounts, percentages and denominators, ignoring line wraps."""
    def normalize(value):
        if german:
            value = re.sub(r"\.(?=\d{3}\b)", "", value).replace(",", ".")
        return "".join(value.replace(",", "").split())
    return [normalize(value) for value in NUMBER.findall(text)]


def anchors(markdown):
    # The paired guides use plain headings, unique within each document.
    return [re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")
            for _, title in HEADING.findall(markdown)]


def link_key(base, href):
    """Require local files and heading targets. Compare translated links by section."""
    url = urlsplit(href)
    if url.scheme or url.netloc:
        require(url.scheme == "https" and url.netloc, f"Unexpected link {href}")
        return href
    path = (base.parent / unquote(url.path)).resolve() if url.path else base
    require(path.is_relative_to(ROOT) and path.exists(), f"{base.name}: missing {href}")
    fragment = None
    if url.fragment:
        require(path.is_file() and path.suffix == ".md", f"Unsupported heading link {href}")
        names = anchors(path.read_text(encoding="utf-8"))
        anchor = unquote(url.fragment)
        require(anchor in names, f"{base.name}: missing heading {href}")
        fragment = names.index(anchor)
    name = str(path.relative_to(ROOT))
    return (re.sub(r"\.(de|en)\.md$", ".md", name), fragment)


def compare_pair(english, german):
    """Compare the structure and technical content of each paragraph, not its wording."""
    def blocks(path):
        text = path.read_text(encoding="utf-8").strip()
        require(len(set(anchors(text))) == len(anchors(text)), f"Duplicate heading in {path}")
        return re.split(r"\n[ \t]*\n", text)

    en, de = blocks(english), blocks(german)
    require(len(en) == len(de), f"{english}: {len(en)} EN blocks vs {len(de)} DE blocks")
    require(f"]({german.name})" in en[1] and f"]({english.name})" in de[1],
            f"Missing language switch in {english.parent}")
    for left, right in zip(en, de):
        hint = f"{english.relative_to(ROOT)} near {left[:55]!r}"
        for pattern, kind in [
            (r"^#+ |^> |^- |^\d+\. |^```\w*|^\|", "structure"),
            (r"```[\s\S]+?```|`[^`\n]+`", "code"),
            (r"<!-- results:\w+ -->", "evidence label"),
        ]:
            require(re.findall(pattern, left, re.M) == re.findall(pattern, right, re.M),
                    f"{hint}: different {kind}")
        for block in (left, right):
            require(block.count("](") == len(LINK.findall(block)), f"{hint}: malformed link")
        a = [link_key(english, link) for _, link in LINK.findall(left)]
        b = [link_key(german, link) for _, link in LINK.findall(right)]
        require(a == b, f"{hint}: different destinations {a} vs {b}")
        # A wrong target language can otherwise have the same normalized name.
        if left != en[1]:
            for path, lang in ((english, "en"), (german, "de")):
                block = left if lang == "en" else right
                for _, href in LINK.findall(block):
                    url = urlsplit(href)
                    if url.scheme or not url.path.endswith(".md"):
                        continue
                    target = path.parent / unquote(url.path)
                    plain = re.sub(r"\.(en|de)\.md$", ".md", target.name)
                    localized = target.with_name(plain[:-3] + "." + lang + ".md")
                    expected = localized if localized.exists() else target.with_name(plain)
                    require(target == expected, f"{hint}: expected {expected.name} for {lang}")
        en_nums = numbers(LINK.sub(r"\1", left))
        de_nums = numbers(LINK.sub(r"\1", right), german=True)
        require(en_nums == de_nums, f"{hint}: numbers {en_nums} vs {de_nums}")
    return "\n\n".join(en), "\n\n".join(de)


def rows(path):
    with path.open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def check_table(pair, name, headers, expected):
    """Match each score to its row and column in both languages."""
    marker = f"<!-- results:{name} -->\n"
    for language, text in enumerate(pair):
        hint = f"{name} ({'DE' if language else 'EN'})"
        require(text.count(marker) == 1, f"Expected one {hint} table")
        lines = text.split(marker)[1].split("\n\n")[0].splitlines()
        require(len(lines) == len(expected) + 2, f"{hint}: unexpected table length")
        cells = [[value.strip() for value in line.removeprefix("|").removesuffix("|").split("|")]
                 for line in lines]
        require(all(len(row) == 3 for row in cells), f"{hint}: expected three columns")
        require(cells[0] == headers[language].split("|"), f"{hint}: check column names")
        require(all(re.fullmatch(r":?-{3,}:?", sep) for sep in cells[1]),
                f"{hint}: invalid Markdown separator")
        for (label, *values), (names, *scores) in zip(cells[2:], expected, strict=True):
            require(label == names[language], f"{hint}: expected {names[language]}, got {label}")
            for cell, score in zip(values, scores, strict=True):
                value = cell[2:-2] if cell.startswith("**") and cell.endswith("**") else cell
                if name == "claw":
                    expected_cell = score.replace(".", ",").replace("%", " %") if language else score
                    valid = value == expected_cell
                else:
                    valid = NUMBER.fullmatch(value) and numbers(value, german=bool(language)) == [score]
                require(valid,
                        f"{hint}: {label} expected {score}, got {cell}")


def reference_rows(page=None):
    """Pin only the seven displayed DeepSeek means, not third-party source code."""
    source = CLAW / "reference-table-2.csv"
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    require(digest == "76bc1da5f639642de62047c1cf7474d6d2e0e897ca6f43fcb3347d7f8b58787c",
            "Table 2 differs from the published DeepSeek rows")
    recorded = rows(source)
    if page is not None:
        # The caller supplies an offline copy. Parse the data tag, never execute the page.
        markup = page.read_bytes()
        require(hashlib.sha256(markup).hexdigest() ==
                "60b02ca4dac0d84a1ec40ec0286c3671f96e6f5dfb0aebe51ae4f9dcf03995a5",
                "Use the reference index.html from revision 115f799d")
        tags = re.findall(rb'<script id="data" type="application/json">(.*?)</script>', markup, re.S)
        require(len(tags) == 1, "Expected one leaderboard dataset")
        section = json.loads(tags[0])["sections"]["claws"]
        groups = [g for g in section["groups"] if g["model"] == "DeepSeek-V4.1-Flash"]
        require(len(groups) == 1, "Expected the published DeepSeek group")
        selected = [{k: str(r[k]).removesuffix(".0") for k in recorded[0]}
                    for r in groups[0]["rows"] if r["source_table"] == "Table 2"]
        require(recorded == selected, "Published means do not match the extracted reference")
    return recorded


def reference_cost(fresh, cached, output):
    return sum(Decimal(rate) * tokens for rate, tokens in
               zip(("0.30", "0.006", "1.20"), (fresh, cached, output), strict=True)) / 1_000_000


def costs_table(fixed, references):
    """A secondary regrade changes the denominator, not the agent run or spend."""
    formula = reference_cost(*(sum(int(r[key]) for r in fixed)
                               for key in ("uncached_input", "cached_input", "output")))
    lines = [
        "| DeepSeek V4.1 Flash | Runs | Passes | Rate | USD per 350 | USD per pass |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    primary, reviewed = (sum(r[key] == "1" for r in fixed) for key in ("initial", "reviewed"))
    lines.append(f"| L.U.K.A.S. | 1 | {primary} → {reviewed} | "
                 f"{primary / len(fixed):.1%} → {reviewed / len(fixed):.1%} | "
                 f"{formula:.2f} | {formula / primary:.4f} → {formula / reviewed:.4f} |")
    for row in references:
        per_pass = Decimal(row["cost_usd"]) / Decimal(row["resolved"])
        lines.append(f'| {row["system"]} | {row["runs"]} | {row["resolved"]} | '
                     f'{row["total_pass1"]}% | {row["cost_usd"]} | {per_pass:.4f} |')
    return "\n".join(lines)


def pilot_totals(path, roster):
    """Match the readable pilot rows to retained records, including timeouts."""
    markdown = path.read_text(encoding="utf-8")
    lines = markdown.split("| Instance | Results |", 1)[1].split("\n\n", 1)[0].splitlines()[2:]
    records = []
    for line in lines:
        task, outcome, turns, seconds, patch, fresh, cached, output = (
            v.strip() for v in line.strip("|").split("|"))
        require(task in roster and seconds.endswith("s"), f"Invalid pilot task or time in {path}")
        records.append([task, outcome, int(turns), int(seconds[:-1]), patch, int(fresh), int(cached), int(output)])
    require(len({r[0] for r in records}) == len(lines), f"Duplicate task in {path.name}")
    totals = [sum(r[i] for r in records) for i in (5, 6, 7)]
    if path.name == "lukas-v2-mini50-1.md":
        # The second pilot has no machine-readable export. Pin the original rows
        # (57086bc), normalizing spaces in task IDs and numeric formatting.
        data = json.dumps(records, separators=(",", ":"), ensure_ascii=False).encode()
        require(hashlib.sha256(data).hexdigest() ==
                "fe4377daf33cf6764df90a2496426995019e8522f1ef7a50def2c4597d938219",
                "Second Python pilot differs from retained records")
    else:
        source = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
        results = source.get("ergebnisse", source["instanzen"])
        expected = []
        for r in results:
            if "resolved" in r:
                mark = "✅" if r["resolved"] else "❌"
            else:
                mark = {"gelöst": "✅", "ungelöst": "❌", "keine Auswertung": "No evaluation"}[r["ergebnis"]]
            expected.append([r["instance"], mark, r["runden"], r["sek"], f'{r["patchBytes"]} B',
                             *(r["usage"][key] for key in ("input", "cacheRead", "output"))])
        require(records == expected, f"{path.name} differs from the original JSON")
        require(totals == [source["tokens"][key] for key in ("input", "cacheRead", "output")],
                f"Inconsistent usage totals in {path.name}")
    return len(records), sum(r[1] == "✅" for r in records), totals


def check_pilots(fixed, guide):
    roster = {r["instance_id"] for r in fixed if r["language"] == "Python"}
    require(len(roster) == 50, "Expected the full Python roster")
    for run, size, passed, name in (
        ("lukas-mini10-1", 10, 7, None),
        ("lukas-reasoning-probe2", 3, 3, None),
        ("lukas-ds-mini50-1", 50, 38, "First Python pilot"),
        ("lukas-v2-mini50-1", 50, 38, "Second Python pilot"),
    ):
        total, solved, usage = pilot_totals(HISTORY / f"{run}.md", roster)
        require((total, solved) == (size, passed), f"Incorrect pilot totals for {run}")
        if name:
            counts = " | ".join(f"{n:,}" for n in usage)
            price = reference_cost(*usage)
            require(f"| {name} | {counts} |" in guide and
                    f"/{run}.md) | {solved}/{total} | {price:.2f} |" in guide,
                    f"Check recorded pilot costs for {run}")


def check_fixed_report(fixed, guide):
    report = (CLAW / "README.md").read_text(encoding="utf-8")
    # Extra grading happened in groups. The report does not allocate every
    # retry to an individual task, so preserve the published group counts.
    groups = [
        ("Sphinx 8269, 8475, 10435, 7985, 11510", 5),
        ("Druid 13704, 15402, 16875", 3),
        ("Axios 5316", 2),
        ("Lucene 11760, 12196", 5),
        ("Jekyll 8761, 8771", 2),
        ("Preact 2927, 4436 and Redis 9733", 3),
    ]
    table = report.split("| Cases | Extra evaluations | Outcome |", 1)[-1].split("\n\n", 1)[0]
    recorded = [(names, int(count)) for names, count in
                re.findall(r"^\| ([^|]+) \| (\d+) \|", table, re.M)]
    require(recorded == groups, "Check the grading groups and extra evaluations")
    revised = [r for r in fixed if r["evidence"] != "original"]
    require(len(revised) == 16 and sum(n for _, n in recorded) == 20,
            "Check the number of tasks and grading events")
    tasks = set()
    for names, _ in recorded:
        for project, ids in re.findall(r"([A-Z][a-z]+) ([\d, ]+)", names):
            for number in re.findall(r"\d+", ids):
                tasks.add(f"{project.lower()}-{number}")
    require(tasks == {r["instance_id"].split("__")[1] for r in revised},
            "Grading record does not match the reviewed roster")

    fresh, cached, output = (sum(int(r[key]) for r in fixed)
                             for key in ("uncached_input", "cached_input", "output"))
    math = (f"= ({fresh:,} × 0.30 + {cached:,} × 0.006 + {output:,} × 1.20) / 1,000,000\n"
            f"    = {reference_cost(fresh, cached, output):.8f}")
    require(math in guide, "Check the reference formula and usage")
    rounded = sum(Decimal(row["estimated_usd"]) for row in fixed)
    # The unrounded charge survives as a reported aggregate only.
    for text in (guide, report):
        require("USD 16.067820744" in text and f"USD {rounded:.4f}" in text,
                "Preserve the two distinct provider totals")


def check_costs(page=None):
    fixed = rows(CLAW / "results.csv")
    guide = (ROOT / "docs/benchmark-costs.md").read_text(encoding="utf-8")
    check_pilots(fixed, guide)
    check_fixed_report(fixed, guide)
    expected = costs_table(fixed, reference_rows(page))
    require(guide.count("<!-- fixed-and-reference -->") == 1 and
            guide.split("<!-- fixed-and-reference -->\n", 1)[-1].split("\n\n", 1)[0] == expected,
            "Check first grading, reviewed denominator and three-run reference prices")
    # These three totals survive only as a historical disclosure.
    adaptive = reference_cost(23_633_131, 553_589_065, 9_467_085)
    require(f"USD {adaptive:.8f}" in guide and f"USD {adaptive / 289:.4f}" in guide,
            "Check retained-attempt pricing for the earlier run")


def verify_disclosures(text, german, wild):
    """Guard the scope of each run as well as the numbers in the tables."""
    variants = [
        (text, False, (
            "exactly one agent attempt per task", "20 grading checks on 16 tasks",
            "7 passes", "no further model calls", "16 new agent attempts",
            "3 fixed `xhigh` runs",
        )),
        (german, True, (
            "genau einen Lösungsversuch je Aufgabe", "20 Nachprüfungen für 16 Aufgaben",
            "7 weitere unveränderte Patches", "ohne weitere Modellaufrufe",
            "16 neue Lösungsversuche", "3 Läufe mit festem `xhigh`",
        )),
    ]
    latest = json.loads((WILD3 / "summary.json").read_text(encoding="utf-8"))
    tau = json.loads((TAU / "summary.json").read_text(encoding="utf-8"))
    expected = wild["simulated_audio_failure_percent"]["run2"]
    restarts = int(wild["run2_all_attempts"]["run2_attempts"]) - wild["tasks"]
    for document, de, phrases in variants:
        plain = " ".join(LINK.sub(r"\1", document).replace("**", "").split())
        claw = plain.split("### Claw-SWE-Bench ", 1)[-1].split("### ", 1)[0]
        for phrase in phrases:
            require(phrase in claw, f"Check Claw scope and regrading disclosure ({phrase})")
        section = plain.split("### WildClawBench ", 1)[-1].split("### ", 1)[0]
        scores = [x for x in numbers(section, german=de) if x.endswith("%")]
        require(scores == [f"{Decimal(n):.3f}%" for n in
                           (latest["groups"]["all"]["percent"], wild["run2_percent"], wild["run1_percent"], expected)],
                "Check all published means and the audio sensitivity calculation")
        cost = latest["accounting"]
        for key, digits in (("including_search_micro_usd", 2), ("upper_micro_usd", 6)):
            amount = Decimal(cost[key]) / 1_000_000
            require(f"{amount:.{digits}f}" in numbers(section, german=de), "Check third run costs")
        tau_section = plain.split("### τ²-Bench ", 1)[-1].split("### ", 1)[0]
        figures = numbers(tau_section, german=de)
        for simulator in ("deepseek-v4.1-flash", "gpt-4.1"):
            run = tau[simulator]["all"]
            amount = Decimal(run["agent_nano_usd"] + run["sim_nano_usd"]) / 1_000_000_000
            for value in (f"{run['passes']}/{run['attempts']}", f"{run['passes'] / run['attempts']:.2%}",
                          f"{amount:.2f}"):
                require(value in figures, f"Check τ²-Bench result for {simulator}")
        require(str(wild["tasks"]) in numbers(section, german=de), "Check the WildClawBench population")
        label = "Fünf Aufgaben wurden nach einer technischen Unterbrechung neu gestartet" if de else "five technical restarts"
        require(restarts == 5 and label in section, "Check the replacement attempts")


def check_figures(text, german):
    """Compare to computed results even if both translations drift in the same way."""
    pair = (text, german)
    fixed = rows(CLAW / "results.csv")
    solved = [sum(row[key] == "1" for row in fixed)
              for key in ("initial", "reviewed", "technical")]
    initial, reviewed, supplementary = solved
    require(reviewed - initial == 7 and supplementary - reviewed == 5,
            "Check rechecks and supplementary records separately")

    def result(n):
        return f"{n}/{len(fixed)} ({n / len(fixed):.1%})"

    # One row per agent run. Only the earlier run involved agent retries.
    check_table(pair, "claw", ("Run|First grading|Final count", "Lauf|Erstwert|Endstand"), [
        (("`xhigh`", "`xhigh`"), result(initial), result(reviewed)),
        (("Adaptive", "Adaptiv"), "278/350 (79.4%)", "289/350 (82.6%)"),
    ])
    formula = reference_cost(*(sum(int(r[key]) for r in fixed)
                               for key in ("uncached_input", "cached_input", "output")))
    estimate = sum(Decimal(row["estimated_usd"]) for row in fixed)
    claw_section = text.split("### Claw-SWE-Bench", 1)[1].split("\n### ", 1)[0]
    amounts = re.findall(r"USD (\d+\.\d+)", claw_section)
    wild = json.loads((WILD / "summary.json").read_text(encoding="utf-8"))
    wild_section = text.split("### WildClawBench", 1)[1].split("\n### ", 1)[0]
    for key in ("run1_percent", "run2_percent"):
        require(f"{Decimal(wild[key]):.3f}%" in wild_section, "Check WildClawBench scores")
    require(f"USD {Decimal(wild['run2_usd']):.2f}" in wild_section, "Check WildClawBench cost")
    require(amounts == [f"{estimate:.2f}", f"{formula:.2f}"], "Check Claw costs and price basis")
    verify_disclosures(text, german, wild)

    first = json.loads((KNOWN / "data/summary.json").read_text(encoding="utf-8"))["combined"]
    known = [first[arm] for arm in ("direct", "prepared", "lukas")]
    decisions = rows(DYNAMIC / "decisions.csv")

    def summarize(group):
        totals = []
        for label in ("native", "simple", "lukas"):
            arm = [x for x in group if x["arm"] == label]
            totals.append(dict(n=len(arm), passed=sum(int(x["passed"]) for x in arm),
                               ticks=sum(int(x["ticks"]) for x in arm)))
        return totals

    primary = summarize([x for x in decisions if x["group"] in {"branch", "update"}])
    all_cases = summarize(decisions)
    arms = [("Grok", "Grok"), ("Prefetch", "Vorabruf"), ("L.U.K.A.S.", "L.U.K.A.S.")]
    check_table(pair, "grok", ("Correct|Run 1|Run 2", "Richtig|Lauf 1|Lauf 2"),
                [(label, f"{a['passed']}/{a['n']}", f"{b['passed']}/{b['n']}")
                 for label, a, b in zip(arms, known, all_cases, strict=True)])
    section = text.split("<!-- results:grok -->")[1].split("\n#")[0]
    detail = section.split("\n\n", 1)[1]
    hits = [f"{x['passed']}/{x['n']}" for x in primary]
    require(hits[0] == hits[2] and re.findall(r"\d+/\d+", detail) == hits[:2],
            f"Expected Grok subset scores {hits}")

    def saving(group, control, digits=1):
        baseline = group[control]
        ratio = group[2]["ticks"] * baseline["passed"] / (baseline["ticks"] * group[2]["passed"])
        return f"{1 - ratio:.{digits}%}"

    metrics = [
        saving(known, 0), saving(known, 1, 2), f"{known[2]['ms'] / known[0]['ms'] - 1:.1%}",
        saving(all_cases, 0), saving(all_cases, 1),
        saving(primary, 1), saving(primary, 0),
    ]
    require(re.findall(r"\d+\.\d+%", section) == metrics, f"Expected Grok figures {metrics}")
    calls = [known[i]["calls"] for i in (0, 2)]
    require(f"from {calls[0]} to {calls[1]}" in section, f"Expected call counts {calls}")

    ends = [x for x in rows(SOAK / "observations.csv") if x["finished"] == "1"]
    counts = [sum(int(x[key]) for x in ends)
              for key in ("restarts", "responses", "expected_denials_or_conflicts")]
    reliability = text.split("### Reliability\n")[-1].split("\n#")[0]
    require(numbers(LINK.sub(r"\1", reliability)) == ["6", *map(str, counts)],
            f"Expected six-hour counters {counts}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference-page", type=Path,
                        help="also check a local copy of the pinned leaderboard HTML")
    options = parser.parse_args()
    root = compare_pair(ROOT / "README.md", ROOT / "README.de.md")
    ops = ROOT / "docs/operations"
    compare_pair(ops / "README.md", ops / "README.de.md")
    for guide in GUIDES:
        for _, href in LINK.findall(guide.read_text(encoding="utf-8")):
            link_key(guide, href)
    print("PASS  EN/DE structure, numbers, commands, local targets and source links")
    for folder in (CLAW, WILD, KNOWN, DYNAMIC, SOAK, WILD3, TAU):
        subprocess.run([sys.executable, "-I", "-S", "-B", str(folder / "verify.py")],
                       check=True, stdout=subprocess.DEVNULL, cwd=folder)
        print(f"PASS  {folder.name} offline check")
    subprocess.run([sys.executable, "-I", "-S", "-B", str(ROOT / "scripts/benchmark_index.py")],
                   check=True, cwd=ROOT)
    check_costs(options.reference_page)
    print("PASS  Cost per pass and references" + (" against downloaded HTML" if options.reference_page else ""))
    check_figures(*root)
    print("PASS  README figures agree with the records. Independent replication is still open.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"FAIL  {error}")
