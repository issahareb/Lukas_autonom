"""Summarises a Lukas Claw-SWE-Bench run from the official harness reports.

    python3 auswertung.py <run_id> <instance_file> [--bench DIR] [--work DIR] [--out DIR]

Reads per instance:
  <work>/logs/run_evaluation/<run_id>/*/<instance>/report.json   (official verdict)
  <bench>/artifacts/<run_id>/<instance>/lukas/result.json        (turns, time, tokens)
Writes <out>/<run_id>.md and <out>/<run_id>.json (default out: ./ergebnisse).
Only the Python standard library is used.
"""
import argparse
import glob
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


def fmt(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("run_id")
    ap.add_argument("instance_file")
    ap.add_argument("--bench", default="/home/user/bench/claw-swe-bench")
    ap.add_argument("--work", default="/home/user/bench/work")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent / "ergebnisse"))
    a = ap.parse_args()

    ids = [l.strip() for l in open(a.instance_file) if l.strip()]
    rows, tot = [], {"input": 0, "output": 0, "cacheRead": 0}
    for iid in ids:
        rep_files = glob.glob(os.path.join(a.work, "logs/run_evaluation", a.run_id, "*", iid, "report.json"))
        verdict, f2p_fail, p2p_fail = "keine Auswertung", [], []
        if rep_files:
            r = json.load(open(rep_files[0]))[iid]
            verdict = "gelöst" if r.get("resolved") else "ungelöst"
            st = r.get("tests_status") or {}
            f2p_fail = (st.get("FAIL_TO_PASS") or {}).get("failure", [])
            p2p_fail = (st.get("PASS_TO_PASS") or {}).get("failure", [])
            if not r.get("patch_successfully_applied", True):
                verdict = "Patch nicht anwendbar"
        res_file = os.path.join(a.bench, "artifacts", a.run_id, iid, "lukas", "result.json")
        res = json.load(open(res_file)) if os.path.exists(res_file) else {}
        u = res.get("usage") or {}
        for k in tot:
            tot[k] += int(u.get(k, 0) or 0)
        rows.append({
            "instance": iid, "ergebnis": verdict, "finish": res.get("finish"),
            "runden": res.get("runden"), "sek": res.get("dauerSek"), "patchBytes": res.get("patchBytes"),
            "usage": u, "f2p_fehler": f2p_fail, "p2p_fehler": p2p_fail,
        })

    n = len(rows)
    geloest = sum(r["ergebnis"] == "gelöst" for r in rows)
    ausgewertet = sum(r["ergebnis"] != "keine Auswertung" for r in rows)
    eingang = tot["input"] + tot["cacheRead"]
    cache = 100 * tot["cacheRead"] / eingang if eingang else 0
    quote = 100 * geloest / n if n else 0
    sek = [r["sek"] for r in rows if isinstance(r["sek"], (int, float))]

    md = [
        f"# Claw-SWE-Bench — Lukas (Lauf `{a.run_id}`)",
        "",
        f"Instanzen: {n} aus `{os.path.basename(a.instance_file)}` · offizielles SWE-bench-Harness · "
        "Lukas' Arbeitscontainer ohne Netz, Auswertungs-Container mit Internet",
        "",
        f"**Gelöst: {geloest} / {n} ({quote:.1f} %)** · ausgewertet: {ausgewertet}",
        "",
        f"Tokens: {fmt(tot['input'])} Eingang frisch, {fmt(tot['cacheRead'])} aus Cache "
        f"({cache:.1f} % Cache-Anteil), {fmt(tot['output'])} Ausgabe"
        + (f" · Ø {sum(sek) / len(sek):.0f} s pro Instanz" if sek else ""),
        "",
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
        {"run_id": a.run_id, "geloest": geloest, "instanzen": n, "quote": round(quote, 1),
         "tokens": tot, "cache_anteil": round(cache, 1), "ergebnisse": rows}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n".join(md))


if __name__ == "__main__":
    main()
