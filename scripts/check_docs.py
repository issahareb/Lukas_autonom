# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Check the two introductions against each other and the public evidence offline."""

import csv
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
KNOWN = BENCH / "grok-4.7"
DYNAMIC = BENCH / "grok-4.7-dynamic"
SOAK = ROOT / "docs/engineering/six-hour-checks"

LINK = re.compile(r"\[([^\]\n]*)\]\(([^)\s]+)\)")
HEADING = re.compile(r"^(#{1,6}) (.+)$", re.M)
NUMBER = re.compile(r"(?<!\w)\d+(?:[.,]\d+)*(?:/\d+)?(?:[ \u00a0]?%)?")
GUIDES = (
    ROOT / "CONTRIBUTING.md", ROOT / "docs/README.md",
    ROOT / "artifacts/api-server/bench/swe/claw/README.md",
    BENCH / "README.md", BENCH / "REVIEW-RECORD.md",
    CLAW / "README.md", KNOWN / "README.md", KNOWN / "README.de.md",
    DYNAMIC / "README.md", SOAK / "README.md",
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
    prices = {"uncached_input": "0.30", "cached_input": "0.006", "output": "1.20"}
    formula = sum(Decimal(rate) * sum(int(row[key]) for row in fixed)
                  for key, rate in prices.items()) / 1_000_000
    estimate = sum(Decimal(row["estimated_usd"]) for row in fixed)
    claw_section = text.split("### Claw-SWE-Bench", 1)[1].split("\n### ", 1)[0]
    amounts = re.findall(r"USD (\d+\.\d+)", claw_section)
    wild = json.loads((BENCH / "wildclaw-glm5-2026-12-20/summary.json").read_text(encoding="utf-8"))
    wild_section = text.split("### WildClawBench", 1)[1].split("\n### ", 1)[0]
    for key in ("run1_percent", "run2_percent"):
        require(f"{Decimal(wild[key]):.3f}%" in wild_section, "Check WildClawBench scores")
    require(f"USD {Decimal(wild['run2_usd']):.2f}" in wild_section, "Check WildClawBench cost")
    require(amounts == [f"{estimate:.2f}", f"{formula:.2f}"], "Check Claw costs and price basis")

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
    root = compare_pair(ROOT / "README.md", ROOT / "README.de.md")
    ops = ROOT / "docs/operations"
    compare_pair(ops / "README.md", ops / "README.de.md")
    for guide in GUIDES:
        for _, href in LINK.findall(guide.read_text(encoding="utf-8")):
            link_key(guide, href)
    print("PASS  EN/DE structure, numbers, commands, local targets and source links")
    for folder in (CLAW, KNOWN, DYNAMIC, SOAK):
        subprocess.run([sys.executable, "-I", "-S", "-B", str(folder / "verify.py")],
                       check=True, stdout=subprocess.DEVNULL, cwd=folder)
        print(f"PASS  {folder.name} offline check")
    check_figures(*root)
    print("PASS  README figures agree with the records. Independent replication is still open.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"FAIL  {error}")
