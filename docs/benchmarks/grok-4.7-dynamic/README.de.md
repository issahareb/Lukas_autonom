# Grok 4.7 · Lauf 2 · Entscheidungen mit Auswahl und Nachträgen

[English](README.md) · 19. Dezember 2026 · Eigene Messung ·
[Lauf 1](../grok-4.7/README.de.md) · [Einzelwerte](decisions.csv) · [Offline-Prüfung](verify.py)

**Wie viel bringt der Agent, wenn bereits ein kleines Programm eindeutigen
Verweisen folgt?** In 60 Fällen mit Auswahl oder Nachtrag sparte L.U.K.A.S.
gegenüber diesem Vorabruf **4,4 % pro richtiger Entscheidung**. Der Vorteil
ist unsicher. Gegenüber Grok mit freier Werkzeugwahl waren es **31,8 %**.
Beide lösten 56 von 60 Fällen. Über alle 90 Fälle löste Grok zwei mehr.

## Ergebnis des abgeschlossenen Laufs

Jede der drei Varianten bearbeitete jeden der 90 Fälle einmal. Die Tabellen
zeigen ausschließlich den vollständigen Neustart. Die 60 Fälle mit Auswahl
oder Nachtrag sind in den 90 enthalten.

| Fälle | Variante | Treffer | API-Aufrufe | USD gesamt | USD je Treffer |
|---|---|---:|---:|---:|---:|
| Auswahl oder Nachtrag | Grok wählt selbst | 56/60 | 269 | 0,621262 | 0,011094 |
| Auswahl oder Nachtrag | Einfacher Vorabruf | 54/60 | 135 | 0,427368 | 0,007914 |
| Auswahl oder Nachtrag | L.U.K.A.S. | 56/60 | 138 | 0,423722 | 0,007566 |
| Alle | Grok wählt selbst | 82/90 | 355 | 0,853778 | 0,010412 |
| Alle | Einfacher Vorabruf | 81/90 | 174 | 0,635298 | 0,007843 |
| Alle | L.U.K.A.S. | 80/90 | 176 | 0,611984 | 0,007650 |

Vor dem Neustart legten wir die Kosten je Treffer gegenüber dem **einfachen
Vorabruf in den 60 Fällen mit Auswahl oder Nachtrag** als Hauptvergleich fest.
Beide Vorabrufvarianten trennten insgesamt nur 0,003646 USD. Zwei zusätzliche
Treffer trugen zum größeren Unterschied pro richtiger Lösung bei. Der Median
der Bearbeitungszeit betrug 7,76 s für L.U.K.A.S., 7,71 s für den einfachen
Vorabruf und 8,88 s für Grok mit freier Werkzeugwahl. L.U.K.A.S. und Grok lösten
je zwei Fälle, an denen die andere Variante scheiterte.

| Aufgabentyp | Grok | Vorabruf | L.U.K.A.S. | Ersparnis ggü. Grok | Ersparnis ggü. Vorabruf |
|---|---:|---:|---:|---:|---:|
| Verlinkte Regel | 26/30 | 27/30 | 24/30 | 12,3 % | −1,9 % |
| Auswahl einer Regel | 28/30 | 28/30 | 28/30 | 30,5 % | 4,1 % |
| Verbindlicher Nachtrag | 28/30 | 26/30 | 28/30 | 32,9 % | 5,1 % |
| Alle | 82/90 | 81/90 | 80/90 | 26,5 % | 2,5 % |

Die zwei Treffer Rückstand gegenüber Grok entstanden bei den verlinkten
Regeln. Über 90 Fälle lag die Trefferquote 2,22 Prozentpunkte niedriger.
Das überschritt unsere Warnschwelle von zwei Punkten. Bei vier der zehn
L.U.K.A.S.-Fehler erschien ein Leseauftrag als Text. Zweimal kam eine
unbegründete Enthaltung. Vier Werte waren falsch, davon drei nach einer
anderen plausiblen Lesart einer Lagerregel. Der ursprüngliche Schlüssel
blieb bestehen. Gleiche Qualität und eine allgemeine Ersparnis von 28 %
sind damit nicht belegt.

## Was haben wir verglichen?

[Lauf 1](../grok-4.7/README.de.md) verwendete zwei bekannte Belege und
wiederholte jeden Fall. Für Lauf 2 erstellten wir zehn Vorlagen für
synthetische deutsche Fälle. Ein Status konnte die geltende Regel bestimmen.
Ein späterer Beleg konnte einen vorläufigen Wert ändern. Die Nachträge
waren vorbereitet. Bei demselben Abruf erhielten alle dieselbe Information.

- **Grok wählt selbst** (`native`). Das Modell wählte verlinkte Belege
  selbst und durfte mehrere gleichzeitig abrufen.
- **Einfacher Vorabruf** (`simple`). Ein Hilfsprogramm folgte jedem
  eindeutigen Verweis, auch nach einer Auswahl durch Grok. Es lieferte JSON.
- **L.U.K.A.S.** (`lukas`). Der [Agentenkern](../../../artifacts/api-server/src/lib/lukas-brain.ts)
  verwendete eine private experimentelle Erweiterung und ein verlustfrei
  lesbares kompaktes Textformat. Grok wählte zwischen Alternativen. Beide
  Vorabrufvarianten starteten mit denselben Belegen. Der Vergleich erfasst
  Ablauf und Darstellung zusammen.

Alle nutzten die Grok-4.7-Responses-API mit niedrigem Denkaufwand und
parallelen Werkzeugaufrufen. Pro Versuch galten höchstens acht API-Aufrufe,
24 Belegabrufe und 180 Sekunden. Pro Aufruf galt ein Limit von 1.024
sichtbaren Ausgabetoken. In jeder Gruppe von 30 Fällen fehlte
sechsmal ein benötigter Wert. Ein Treffer verlangte den richtigen Wert
mit passendem Datentyp, bei fehlender Angabe eine Enthaltung, sowie genau
die nötigen Quellen in der gelesenen Version. Ein separater Lösungsschlüssel
diente der Auswertung. Dasselbe Team entwickelte Fälle und Bewertung.

## Warum gab es einen Neustart?

Der erste Versuch endete im 29. Fall. Jede Variante hatte 27 von 28 Fällen
gelöst. Bei L.U.K.A.S. lieferten 84 von 208 Abrufen bereits gelesene Belege.
L.U.K.A.S. verbrauchte mehr Denktoken und kostete 8,2 % mehr pro Treffer
als Grok. Für den Neustart kennzeichneten alle drei Varianten gelieferte
Belege als gelesen. Sie verhinderten doppelte Abrufe und entfernten das
Lesewerkzeug, sobald kein ungelesener Verweis mehr sichtbar war. Modell,
Reihenfolge und Lösungsschlüssel blieben gleich. Auch Schwankungen der
Modellantworten und der Cache-Nutzung können den Preis beeinflussen.

Die folgenden Trefferzahlen stammen aus dem Neustart.

| Fälle nach bisheriger Nutzung | Grok | Vorabruf | L.U.K.A.S. |
|---|---:|---:|---:|
| Erste 28 Fälle | 26/28 | 26/28 | 26/28 |
| Unterbrochener Fall | 0/1 | 0/1 | 0/1 |
| Erstmals vorgelegte Fälle | 56/61 | 55/61 | 54/61 |
| Davon mit Regelauswahl | 20/21 | 20/21 | 20/21 |
| Davon mit Nachtrag | 19/20 | 17/20 | 19/20 |

Die 61 neuen Fälle stammen aus denselben Vorlagen. Von den 41 mit Auswahl
oder Nachtrag lösten Grok und L.U.K.A.S. je 39 und der Vorabruf 37.
Beim gestoppten Versuch
waren 0,888212 USD für 266 Aufrufe bestätigt. Für die letzte Anfrage
fehlt der Gebührenbeleg. Der Neustart umfasste **705 Aufrufe für
2,101060 USD**. Die abgebrochene Messung dient der Diagnose und ist in
der herunterladbaren Tabelle nicht enthalten.

## Unsicherheit und Nachrechnung

Die Kosten je Treffer umfassen alle API-Gebühren einschließlich der Fehler,
geteilt durch die Zahl der richtigen Lösungen. Die Ersparnis ist eins minus
das Verhältnis dieser Kosten bei L.U.K.A.S. zu denen der Vergleichsvariante.
Die Tabelle zeigt beschreibende 95-%-Spannen. Das Skript zieht Fälle oder
ganze Vorlagen jeweils 10.000-mal mit Zurücklegen. Die drei Varianten bleiben
dabei zusammen. Ausgehend vom Startwert 8227 werden der 250. und der
9.750. Wert der sortierten Ergebnisse ausgewiesen.

| Fälle | Vergleich | Ersparnis | Nach Fällen | Nach Vorlagen |
|---|---|---:|---:|---:|
| 60 | Einfacher Vorabruf | 4,39 % | −1,86 % bis 10,58 % | −2,18 % bis 9,93 % |
| 60 | Grok wählt selbst | 31,80 % | 26,10 % bis 37,37 % | 25,47 % bis 37,82 % |
| 90 | Einfacher Vorabruf | 2,47 % | −5,98 % bis 9,88 % | −2,96 % bis 7,41 % |
| 90 | Grok wählt selbst | 26,53 % | 18,86 % bis 32,94 % | 18,86 % bis 32,67 % |

Im Hauptordner des Projekts genügt Python ab Version 3.11.

```sh
python3 -I -S -B docs/benchmarks/grok-4.7-dynamic/verify.py
```

Die [CSV-Datei](decisions.csv) enthält laufende Fallnummern und Vorlagencodes
von A bis J. Die Zeilen bewahren die Reihenfolge der Varianten. In jedem
Block von sechs Fällen kommen alle sechs Reihenfolgen vor. Cache-Token
sind in der Eingabe enthalten, Denktoken in der Ausgabe. Eine Million Token
kostete 2 USD für neue Eingaben, 0,50 USD für wiederverwendete Eingaben
und 6 USD für Ausgaben. Zehn Milliarden Abrechnungseinheiten entsprechen
einem USD. Die Zeiten in Millisekunden enthalten die Abrufe und die API-Latenz.

Das [Skript](verify.py) prüft offline die Prüfsumme, die Zuordnung der
Fälle, die Tokenkosten und die Berechnungen. Aufgaben, Lösungsschlüssel,
Rohantworten, Protokolle und experimenteller Adapter bleiben privat.
Leser können die Statistik aus den gemeldeten Bewertungen nachrechnen.
Eine unabhängige Neubewertung und Wiederholung stehen aus. Die Angaben
schließen Hosting aus und erlauben keine Aussage über App-Preise oder
interne Rechenkosten des Anbieters.
