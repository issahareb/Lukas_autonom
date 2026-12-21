# SPDX-License-Identifier: AGPL-3.0-only
"""Build only the public static pages. No network, dependencies or model calls."""
import argparse
import json
from html import escape
from pathlib import Path
from shutil import copyfile

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[2] / "benchmarks.json"
DATA = json.loads(SOURCE.read_text(encoding="utf-8"))
HOME = DATA["overview"]
GITHUB = "https://github.com/issahareb/Lukas_autonom"


def render(de):
    def tr(en, german):
        return german if de else en

    def fmt(x):
        return str(x).replace(".", ",") if de else str(x)

    def usd(x):
        return fmt(f"{x:.2f}") + " USD"

    def pct(x):
        return fmt(x) + tr("%", " %")

    def links(row, previous=False):
        items = [(row["report"], tr("Full report", "Zum Bericht")),
                 (row["records"], tr("Data", "Daten")),
                 (row["verifier"], tr("Verify", "Prüfskript"))]
        if previous:
            items.append((row["previous_report"], tr("Earlier results", "Frühere Ergebnisse")))
        return '<div class="links">' + "".join(
            f'<a href="{escape(url)}">{label}<span aria-hidden="true"> ↗</span></a>'
            for url, label in items) + "</div>"

    w, ds, gpt, swe, known, rules = DATA["runs"]
    lang = tr("en", "de")
    title = tr("L.U.K.A.S. benchmark results", "L.U.K.A.S. Benchmark-Ergebnisse")
    desc = tr("Task scores, costs and grading notes for WildClawBench, τ²-Bench (Tau2-Bench) on Exgentic and Claw-SWE-Bench.",
              "Wertungen, Kosten und Prüfprotokolle zu WildClawBench, τ²-Bench (Tau2-Bench) mit Exgentic und Claw-SWE-Bench.")
    canonical = HOME + tr("", "de/")
    prefix = tr("./", "../")
    structured = {
        "@context": "https://schema.org", "@type": "CollectionPage", "name": title,
        "url": canonical, "description": desc, "inLanguage": lang,
        "dateModified": DATA["updated"], "isPartOf": {"@type": "SoftwareSourceCode", "name": DATA["project"],
                                                      "codeRepository": GITHUB},
        "hasPart": [{"@type": "Article", "headline": row["benchmark"] + " · " + row.get("scenario", row["model"]),
                     "url": row["report"], "datePublished": row["date"]}
                    for row in (w, ds, swe, known, rules)],
    }
    bars = ""
    for k, label, name in [("wildclaw", "WildClawBench", tr("Mean score", "Mittelwert")),
                            ("tau2", "τ²-Bench", tr("Customer service", "Kundenservice")),
                            ("claw", "Claw-SWE-Bench", tr("Software fixes", "Softwarefehler")),
                            ("grok", "Grok 4.7", tr("Business cases", "Geschäftsfälle"))]:
        bars += f'<a href="#{k}">{label}<small>{name} ↓</small></a>'
    scores = ""
    for label, value in [(tr("Previous", "Zuvor"), w["previous_percent"]), (tr("Latest", "Aktuell"), w["percent"])]:
        scores += f'<div class="measure"><span>{label}</span><span class="track"><i style="width:{value}%"></i></span><b>{pct(value)}</b></div>'
    domains = ""
    for key, name in (("retail", "Retail"), ("airline", "Airline"), ("telecom", "Telecom")):
        cells = "".join(f'<td>{x["domains"][key]["passes"]}/{x["domains"][key]["attempts"]}</td>' for x in (ds, gpt))
        domains += f'<tr><th scope="row">{name}</th>{cells}</tr>'
    for label, metric in [(tr("Solved", "Gelöst"), lambda x: f'{x["passed"]}/{x["tasks"]}'),
                          (tr("Success rate", "Erfolgsquote"), lambda x: pct(x["percent"])),
                          (tr("Ungraded", "Unbewertet"), lambda x: x["ungraded"]),
                          (tr("Model costs", "Modellkosten"), lambda x: usd(x["usd"]))]:
        domains += f'<tr><th scope="row">{label}</th><td>{metric(ds)}</td><td>{metric(gpt)}</td></tr>'
    other = ""
    for x, name in [(known, tr("Known records", "Bekannte Daten")), (rules, tr("Changing rules", "Geänderte Regeln"))]:
        other += f'<li><a href="{x["report"]}">{name} ↗</a><b>{x["passed"]}/{x["tasks"]}</b><span>{usd(x["usd"])}</span></li>'
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · WildClawBench, Tau2-Bench, Claw-SWE-Bench</title>
<meta name="description" content="{desc}"><meta name="theme-color" content="#f7f8fb">
<link rel="canonical" href="{canonical}">
<link rel="alternate" hreflang="en" href="{HOME}"><link rel="alternate" hreflang="de" href="{HOME}de/">
<link rel="alternate" hreflang="x-default" href="{HOME}"><link rel="alternate" type="application/json" href="{HOME}benchmarks.json">
<meta property="og:title" content="{title}"><meta property="og:description" content="{desc}">
<meta property="og:type" content="website"><meta property="og:url" content="{canonical}">
<link rel="stylesheet" href="{prefix}style.css">
<script type="application/ld+json">{json.dumps(structured, ensure_ascii=False)}</script>
</head>
<body>
<header><a class="brand" href="{GITHUB}"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#2848cb"/><path d="M7 22h18M9 18v-4m7 4V7m7 11v-8" stroke="#fff" stroke-width="3"/></svg>L.U.K.A.S.</a>
<div><a href="{prefix}benchmarks.json">JSON ↓</a><a href="{tr('de/', '../')}" lang="{tr('de','en')}" hreflang="{tr('de','en')}">{tr('Deutsch','English')}</a></div></header>
<main>
<p class="date"><time datetime="{DATA['updated']}">{tr('21 December 2026','21. Dezember 2026')}</time> · {tr('Project measurements','Eigene Messungen')}</p>
<h1>{tr('Benchmark results','Benchmark-Ergebnisse')}</h1>
<p class="lead">{tr('What did L.U.K.A.S. solve, and how much did the runs cost? Each report links the evidence and explains how failures counted.', 'Was hat L.U.K.A.S. gelöst und was haben die Läufe gekostet? Jeder Bericht verlinkt die Daten und erklärt, wie Fehler in die Wertung eingingen.')}</p>
<nav aria-label="{tr('Results','Ergebnisse')}">{bars}</nav>
<section id="wildclaw"><div class="kicker">01 &nbsp; / &nbsp; GLM-5</div>
<h2>WildClawBench</h2>
<div class="split"><div><p>{tr('Mean score across 60 tasks with partial credit. All 12 zeros count, including three timeouts.', 'Mittlere Punktzahl über 60 Aufgaben mit Teilwertungen. Alle 12 Nullen zählen mit, darunter drei Zeitüberschreitungen.')}</p>
<p>{tr('The third run included Brave Search, extra media tools, a substitute audio judge and technical rechecks.', 'Im dritten Lauf kamen Brave Search, weitere Medienwerkzeuge, ein Ersatz für den Audioprüfer und technische Nachprüfungen zum Einsatz.')}</p></div>
<div class="box">{scores}
<p>{tr('Estimated cost including search', 'Geschätzte Kosten inklusive Suche')} <strong>{usd(w['estimated_usd'])}</strong></p>
<small>{tr('Upper bound with one unsettled request','Obergrenze mit einer offenen Anfrage')} {fmt(w['upper_usd'])} USD</small></div></div>
{links(w, True)}</section>
<section id="tau2"><div class="kicker">02 &nbsp; / &nbsp; Exgentic · DeepSeek V4.1 Flash</div>
<h2>τ²-Bench <span>(Tau2-Bench)</span></h2>
<div class="split"><div><p>{tr('The agent used DeepSeek V4.1 Flash in both runs. The table names each simulated customer. The agent output limit also changed, so the difference cannot be attributed to the customer alone.', 'Der Agent nutzte beide Male DeepSeek V4.1 Flash. Die Tabelle nennt die Modelle für den simulierten Kunden. Auch das Ausgabelimit des Agenten änderte sich. Der Unterschied lässt sich daher keiner einzelnen Ursache zuordnen.')}</p>
<p>{tr('All assigned cases count. Prices include agent and customer.', 'Alle zugeteilten Fälle zählen. Der Preis umfasst Agent und Kunde.')}</p></div>
<table><thead><tr><th>{tr('Customer','Kunde')}</th><th>DeepSeek<br>V4.1 Flash</th><th>GPT-4.1</th></tr></thead><tbody>{domains}</tbody></table></div>
{links(ds)}</section>
<section id="claw"><div class="kicker">03 &nbsp; / &nbsp; DeepSeek V4.1 Flash · xhigh</div>
<h2>Claw-SWE-Bench</h2>
<div class="split"><div><p>{tr('One agent attempt per task. The original grading counted 270 passes. Technical rechecks of unchanged patches added seven. Three missing reports count as zero.', 'Ein Agentenversuch pro Aufgabe. Die erste Auswertung ergab 270 Treffer. Technische Nachprüfungen unveränderter Patches ergaben sieben weitere. Drei fehlende Prüfberichte zählen als null.')}</p></div>
<div class="box"><strong class="metric">{swe['passed']}/{swe['tasks']}</strong> · {pct(swe['percent'])}
<p>{tr('Model costs','Modellkosten')} <strong>{usd(swe['usd'])}</strong></p></div></div>
{links(swe, True)}</section>
<section id="grok"><div class="kicker">04 &nbsp; / &nbsp; {tr('Synthetic decisions','Synthetische Entscheidungen')}</div>
<h2>Grok 4.7</h2>
<p>{tr('Correct decisions and API charges for L.U.K.A.S. only. The first experiment used 100 cases twice. The second used 90 cases with changing rules.', 'Richtige Entscheidungen und API-Kosten für L.U.K.A.S. Im ersten Versuch wurden 100 Fälle zweimal bearbeitet, im zweiten 90 Fälle mit wechselnden Regeln.')}</p>
<ul>{other}</ul></section>
<section class="review"><h2>{tr('Check the results','Ergebnisse prüfen')}</h2>
<p>{tr('The project ran these tests. Independent replication is still open. Costs exclude hosting. You can check the arithmetic from a local checkout without calling any model.', 'Alle Tests stammen vom Projekt. Die unabhängige Bestätigung steht noch aus. Hosting ist in den Kosten nicht enthalten. Die Rechnung lässt sich in einer lokalen Kopie ohne Modellaufrufe prüfen.')}</p>
<code>python3 -I -S -B scripts/check_docs.py</code>
<div class="links"><a href="{DATA['reports']}">{tr('Verification guide','Prüfanleitung')} ↗</a><a href="{GITHUB}">{tr('Source on GitHub','Quellcode auf GitHub')} ↗</a></div>
</section>
</main><footer><span>L.U.K.A.S. · Issa Hareb</span><a href="https://issahareb.me/{tr('en/','')}portfolio#benchmarks">Portfolio ↗</a></footer>
</body></html>
"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path, help="New directory for the static site")
    out = parser.parse_args().target
    out.mkdir(exist_ok=False)
    (out / "de").mkdir()
    for lang in ("", "de"):
        (out / lang / "index.html").write_text(render(bool(lang)), encoding="utf-8")
    (out / ".nojekyll").touch()
    copyfile(HERE / "style.css", out / "style.css")
    copyfile(SOURCE, out / SOURCE.name)
    (out / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"<url><loc>{HOME}{path}</loc></url>\n" for path in ("", "de/")) + "</urlset>\n",
        encoding="utf-8")
