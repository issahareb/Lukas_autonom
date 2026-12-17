# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Summarises a Lukas Claw-SWE-Bench run from the official harness reports.

    python3 auswertung.py <run_id> <instance_file> [--bench DIR] [--work DIR] [--out DIR]
    python3 auswertung.py <name> --teil <run_id> <file> --teil <run_id> <file> ...
        (one summary over several runs, e.g. 50 Verified-Mini + 300 Multilingual = 350)

Reads per instance:
  <work>/logs/run_evaluation/<run_id>/*/<instance>/report.json   (official verdict)
  <bench>/artifacts/<run_id>/<instance>/lukas/result.json        (turns, time, tokens)
Writes <out>/<run_id>.md and <out>/<run_id>.json (default out: ./ergebnisse).
Only the Python standard library is used.
"""
import argparse
import glob
import math
from collections import Counter
import json
import os
from pathlib import Path

# Claw-SWE-Bench leaderboard, base model DeepSeek-V4.1-Flash, mean of 3 runs over
# all 350 instances (50 Verified-Mini + 300 Multilingual). Source:
# https://claw-swe-bench.github.io/ (Table 2). No per-subset numbers are published.
RANGLISTE_DEEPSEEK = [
    ("Hermes Agent", 81.7, 96.9),
    ("OpenClaw", 79.8, 97.3),
    ("nanobot", 79.6, 84.2),
    ("DeepSeek Harness", 76.5, 96.3),
    ("ZeroClaw", 76.1, 95.3),
    ("Meta-Harness", 74.9, 86.6),
    ("GenericAgent", 71.5, 88.1),
]


# Language of each benchmark repository (SWE-bench Verified-Mini is all Python).
SPRACHE = {
    "apache": "Java", "google": "Java", "projectlombok": "Java", "javaparser": "Java", "reactivex": "Java",
    "fasterxml": "Java", "mockito": "Java",
    "preactjs": "JS/TS", "axios": "JS/TS", "vuejs": "JS/TS", "babel": "JS/TS", "mrdoob": "JS/TS",
    "immutable-js": "JS/TS", "facebook": "JS/TS",
    "tokio-rs": "Rust", "sharkdp": "Rust", "astral-sh": "Rust", "uutils": "Rust", "nushell": "Rust",
    "burntsushi": "Rust",
    "caddyserver": "Go", "prometheus": "Go", "gin-gonic": "Go", "gohugoio": "Go", "hashicorp": "Go",
    "rubocop": "Ruby", "fastlane": "Ruby", "jekyll": "Ruby", "faker-ruby": "Ruby", "fluent": "Ruby",
    "jordansissel": "Ruby",
    "laravel": "PHP", "phpoffice": "PHP", "php-cs-fixer": "PHP", "briannesbitt": "PHP",
    "redis": "C/C++", "fmtlib": "C/C++", "jqlang": "C/C++", "micropython": "C/C++", "valkey-io": "C/C++",
    "nlohmann": "C/C++",
}
PYTHON_REPOS = {"django", "sympy", "sphinx-doc", "matplotlib", "scikit-learn", "astropy", "pydata",
                "pytest-dev", "pylint-dev", "psf", "mwaskom", "pallets"}


def sprache(iid: str) -> str:
    owner = iid.split("__", 1)[0]
    return "Python" if owner in PYTHON_REPOS else SPRACHE.get(owner, "andere")


def fmt(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("run_id", help="run_id, or the summary name with --teil")
    ap.add_argument("instance_file", nargs="?")
    ap.add_argument("--teil", nargs=2, action="append", metavar=("RUN_ID", "FILE"), default=[])
    ap.add_argument("--bench", default="/home/user/bench/claw-swe-bench")
    ap.add_argument("--work", default="/home/user/bench/work")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent / "ergebnisse"))
    ap.add_argument("--lite80", action="store_true", help="Nur vollständige Läufe mit 10 Instanzen pro Sprache akzeptieren")
    a = ap.parse_args()

    teile = a.teil or [(a.run_id, a.instance_file)]
    if any(f is None for _, f in teile):
        ap.error("instance_file or --teil is required")
    paare = [(rid, l.strip()) for rid, f in teile for l in open(f) if l.strip()]
    if not paare or len({iid for _, iid in paare}) != len(paare):
        ap.error("Leere Liste oder doppelte Instanz. Pro Aufgabe ist nur ein Versuch zulässig.")
    if a.lite80 and Counter(sprache(iid) for _, iid in paare) != {lang: 10 for lang in {*SPRACHE.values(), "Python"}}:
        ap.error("Lite-80 erfordert je zehn Aufgaben in den acht Sprachen.")
    quellen = " + ".join(f"`{os.path.basename(f)}`" for _, f in teile)
    rows, tot = [], {"input": 0, "output": 0, "cacheRead": 0}
    for rid, iid in paare:
        rep_files = glob.glob(os.path.join(a.work, "logs/run_evaluation", rid, "*", iid, "report.json"))
        verdict, f2p_fail, p2p_fail = "keine Auswertung", [], []
        if len(rep_files) > 1:
            ap.error(f"{iid}: mehrere offizielle Berichte, Zuordnung prüfen")
        if rep_files:
            r = json.load(open(rep_files[0]))[iid]
            if type(r.get("resolved")) is not bool:
                ap.error(f"{iid}: ungültiges Urteil im Bericht")
            verdict = "gelöst" if r.get("resolved") else "ungelöst"
            st = r.get("tests_status") or {}
            f2p_fail = (st.get("FAIL_TO_PASS") or {}).get("failure", [])
            p2p_fail = (st.get("PASS_TO_PASS") or {}).get("failure", [])
            if not r.get("patch_successfully_applied", True):
                verdict = "Patch nicht anwendbar"
        res_file = os.path.join(a.bench, "artifacts", rid, iid, "lukas", "result.json")
        res = json.load(open(res_file)) if os.path.exists(res_file) else {}
        if a.lite80 and (not rep_files or not res):
            ap.error(f"{iid}: Bericht oder Agentenergebnis fehlt")
        u = res.get("usage") or {}
        for k in tot:
            tot[k] += int(u.get(k, 0) or 0)
        rows.append({
            "instance": iid, "run_id": rid, "sprache": sprache(iid), "ergebnis": verdict, "finish": res.get("finish"),
            "runden": res.get("runden"), "sek": res.get("dauerSek"), "patchBytes": res.get("patchBytes"),
            "usage": u, "f2p_fehler": f2p_fail, "p2p_fehler": p2p_fail,
        })

    n = len(rows)
    geloest = sum(r["ergebnis"] == "gelöst" for r in rows)
    ausgewertet = sum(r["ergebnis"] != "keine Auswertung" for r in rows)
    eingang = tot["input"] + tot["cacheRead"]
    cache = 100 * tot["cacheRead"] / eingang if eingang else 0
    quote = round(100 * geloest / n, 1) if ausgewertet == n else None
    status = (f"**Gelöst: {geloest} / {n} ({quote:.1f} %)**" if quote is not None
              else f"**Zwischenstand** · {ausgewertet} von {n} ausgewertet · {geloest} gelöst · Gesamtquote offen")
    kosten = [r["usage"].get("costUsd") for r in rows]
    belege = [c for c in kosten if type(c) in (float, int) and math.isfinite(c) and c >= 0]
    summe = round(math.fsum(belege), 8) if belege else None
    sek = [r["sek"] for r in rows if isinstance(r["sek"], (int, float))]

    md = [
        f"# Claw-SWE-Bench — Lukas (Lauf `{a.run_id}`)",
        "",
        f"Instanzen: {n} aus {quellen} · offizielles SWE-bench-Harness · "
        "Lukas' Arbeitscontainer ohne Netz, Auswertungs-Container mit Internet",
        "",
        status,
        "",
        (f"Gemeldete Kosten für {len(belege)} von {n} Aufgaben: {summe:.4f} USD"
         if summe is not None else "Keine Kostenbelege verfügbar."),
        "",
        f"Tokens: {fmt(tot['input'])} Eingang frisch, {fmt(tot['cacheRead'])} aus Cache "
        f"({cache:.1f} % Cache-Anteil), {fmt(tot['output'])} Ausgabe"
        + (f" · Ø {sum(sek) / len(sek):.0f} s pro Instanz" if sek else ""),
        "",
    ]
    spr = {}
    for r in rows:
        g, t = spr.get(r["sprache"], (0, 0))
        spr[r["sprache"]] = (g + (r["ergebnis"] == "gelöst"), t + 1)
    if len(spr) > 1 and quote is not None:
        md += ["| Sprache | gelöst | Quote |", "|---|--:|--:|"]
        md += [f"| {k} | {g} / {t} | {100 * g / t:.1f} % |" for k, (g, t) in sorted(spr.items(), key=lambda x: -x[1][1])]
        md.append("")
    md += [
        "| Instanz | Ergebnis | Runden | Zeit | Patch | Eingang frisch | Cache | Ausgabe |",
        "|---|---|--:|--:|--:|--:|--:|--:|",
    ]
    for r in rows:
        u = r["usage"]
        zeichen = {"gelöst": "✅", "ungelöst": "❌"}.get(r["ergebnis"], "⚠️ " + r["ergebnis"])
        md.append(f"| {r['instance']} | {zeichen} | {r['runden']} | {r['sek']}s | {r['patchBytes']} B | "
                  f"{u.get('input', 0)} | {u.get('cacheRead', 0)} | {u.get('output', 0)} |")
    md += [
        "",
        "## Zum Vergleich: Rangliste mit DeepSeek-V4.1-Flash",
        "",
        "| System | gelöst (Pass@1) | Cache-Anteil |",
        "|---|--:|--:|",
    ]
    md += [f"| {s} | {p:.1f} % | {c:.1f} % |" for s, p, c in RANGLISTE_DEEPSEEK]
    md += [
        "",
        "Achtung: Die Ranglistenwerte sind Mittel aus 3 Läufen über **alle 350 Instanzen** "
        "(50 Verified-Mini in Python + 300 Multilingual in Java, Go, Rust, JS/TS, C/C++, Ruby, PHP). "
        "Werte nur für die 50 Verified-Mini-Instanzen veröffentlicht die Rangliste nicht. "
        "Ein Lauf über einen Teil ist ein Hinweis, kein Ranglistenplatz.",
    ]
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{a.run_id}.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    (out / f"{a.run_id}.json").write_text(json.dumps(
        {"run_id": a.run_id, "teile": [list(t) for t in teile], "sprachen": spr, "geloest": geloest, "instanzen": n, "quote": quote,
         "ausgewertet": ausgewertet, "gemeldeteKostenUsd": summe, "kostenBelege": len(belege),
         "tokens": tot, "cache_anteil": round(cache, 1), "ergebnisse": rows}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n".join(md))


if __name__ == "__main__":
    main()
