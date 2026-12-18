# Geschäftsentscheidungen mit Grok 4.7

[English](README.md) · 17. Dezember 2026 · Eigene Messung des Projekts

**Wenn L.U.K.A.S. Fall und Regel vorab abruft, sinken die Modellkosten pro
richtiger Antwort um 28,0 %.** Grok 4.7 bearbeitete in jeder Variante dieselben
100 synthetischen Geschäftsfälle zweimal. Die beiden Hauptvarianten lösten
gleich viele Aufgaben richtig. Die Fehler verteilten sich unterschiedlich.

| Wer ruft Fall und Regel ab? | Richtig | Aufrufe | Gesamt in USD | USD je Treffer | Median | 95. Perzentil |
|---|---:|---:|---:|---:|---:|---:|
| Grok mit Werkzeugen | 196/200 | 600 | 1,387192 | 0,007078 | 4,59 s | 9,41 s |
| L.U.K.A.S. vor dem Modellaufruf | 196/200 | 200 | 0,998428 | 0,005094 | 4,30 s | 12,11 s |
| Kontrollprogramm vor dem Modellaufruf | 195/200 | 200 | 1,020514 | 0,005233 | 4,49 s | 13,94 s |

In der Kontrollgruppe bekam Grok dieselbe vorbereitete Eingabe wie bei
L.U.K.A.S. Die Prüfsummen der ersten Anfragen stimmen überein. Dann betrug
die Ersparnis **2,66 %** und kann Zufall sein. Der größte Teil des Vorteils
kam also dadurch zustande, dass die Software die beiden bekannten Datensätze
direkt abruft. Die Messung gilt für diesen optionalen Ablauf mit bekannten
Kennungen. Aussagen über freie Recherche, allgemeine Chats, andere Modelle
oder die gesamten Betriebskosten lassen sich daraus kaum ableiten.

## Ergebnisse beider Läufe

| Lauf | Grok mit Werkzeugen | L.U.K.A.S. | Vorbereitete Kontrolle | Ersparnis je Treffer gegenüber Werkzeugen |
|---|---:|---:|---:|---:|
| Erster Lauf | 99/100 · 0,697770 USD | 99/100 · 0,506000 USD | 97/100 · 0,478910 USD | 27,5 % |
| Umgekehrte Reihenfolge | 97/100 · 0,689422 USD | 97/100 · 0,492428 USD | 98/100 · 0,541604 USD | 28,6 % |

Nach den ersten 30 Fällen fiel die [Entscheidung zur Wiederholung](../../../artifacts/api-server/bench/business/REPLICATION.md).
Im zweiten Lauf kehrte sich bei jedem Fall die Reihenfolge der Varianten um.
Die Eingaben blieben gleich. Die 100 Fälle stammen aus zehn Vorlagen mit je
zehn Abwandlungen. Die Wiederholung prüft die Stabilität an denselben Fällen.

* **Qualität.** Beide Hauptvarianten lösten 194 Durchgänge gemeinsam richtig
  und lagen zweimal gemeinsam falsch. Je zweimal hatte nur eine der beiden
  Varianten recht. Bei drei Reisekostenfällen und einem Angebot lieferte
  L.U.K.A.S. einen leeren Wert statt eines Betrags. [Alle Fehler](data/failures.csv)
* **Kosten.** L.U.K.A.S. war in 174 von 200 Durchgängen günstiger. In neun
  von zehn Gruppen sank der Preis je Treffer. Bei Angeboten stieg er um
  9,0 %. [Alle Gruppen](data/families.csv)
* **Zeit.** Die summierte Dauer stieg um 5,6 % von 1.064,6 auf 1.124,0 Sekunden.
  Der Median sank, während langsame Antworten länger dauerten.

## Messmethode und Unsicherheit

Bei einer Rechnung muss Grok zum Beispiel eine gebuchte Gutschrift von einer
vorgemerkten Zahlung unterscheiden und die gültige Regel zum Kontenabgleich
anwenden. Im direkten Lauf ruft Grok selbst `read_case` und `recall` auf.
L.U.K.A.S. liest beide freigegebenen Datensätze vorab anhand ihrer Kennungen
und prüft anschließend Datentyp und Quellenverweise der Antwort. Das
Kontrollprogramm liefert Grok dieselben Daten. Bei allen Durchgängen waren
beide Lesevorgänge nachweisbar.

Alle Varianten nutzten Grok 4.7 über die Responses-API mit niedrigem
Denkaufwand, höchstens 1.024 sichtbaren Ausgabetokens pro Aufruf, 90 Sekunden
Zeitlimit und höchstens drei aufeinanderfolgenden Modellaufrufen. Die isolierte
PostgreSQL-Datenbank enthielt 100 gültige Regeln, 100 alte Fassungen und
600 Ablenkeinträge. Nur der exakte Wert im richtigen Datentyp mit beiden
Quellenkennungen in richtiger Reihenfolge und zwei nachgewiesenen Abrufen
zählte als Treffer. Ein Prüfprogramm verglich mit separaten Musterlösungen.
[Versuchsplan](../../../artifacts/api-server/bench/business/PROTOCOL.md) ·
[Auswertung der Antworten](../../../artifacts/api-server/bench/business/grade.py)

Der Preis je Treffer enthält alle gemeldeten Modellkosten einschließlich
der Fehler, geteilt durch die Trefferzahl. Aus dem Verhältnis dieser Preise
ergibt sich die prozentuale Ersparnis. Die API meldet zehn Milliarden
Abrechnungseinheiten je US-Dollar. Cache-Treffer sind berücksichtigt.
Eine unabhängige Rechnungsprüfung fehlt. Hosting, Datenbank und Entwicklung
bleiben außen vor. Die drei Varianten kosteten zusammen 3,406134 USD.
Vier separate Vorläufe mit je zwölf einfacheren Fällen und einem Datenabruf
kosteten zusammen 0,351544 USD. Beide Varianten erreichten dort 46/48.
[Vorläufe](data/pilots.json)

Für die folgenden 95-%-Intervalle wurden 10.000 Stichproben mit Zurücklegen
gezogen. Beide Läufe und alle Varianten eines Falls blieben zusammen.
Gegenüber Grok mit Werkzeugen lag das Intervall für die Ersparnis bei
23,60 % bis 32,11 % über Fälle und 17,28 % bis 37,26 % über Vorlagen.
Bei vorbereiteten Daten lagen diese Intervalle bei −2,45 % bis 7,39 % und
−0,99 % bis 5,62 %. Das Intervall für die Differenz der Trefferquoten
gegenüber der Werkzeugvariante lag über Fälle bei −2 bis +2 Prozentpunkten.
Zehn Vorlagen begrenzen die Aussagekraft.

## Zahlen offline prüfen

Im Hauptverzeichnis des Repositorys mit LF-Zeilenenden genügt Python ab 3.11
mit seiner Standardbibliothek.

```sh
python3 -I -B docs/benchmarks/grok-4.7/verify.py
```

Das [Prüfskript](verify.py) kontrolliert [Dateiprüfsummen](SHA256SUMS),
Lösungsschlüssel, Prüfsummen der Anfragen, Reservierungen und Verbrauchsdaten.
Es berechnet alle fünf veröffentlichten Tabellen in einem temporären Verzeichnis
neu. Dafür braucht es weder API-Schlüssel noch Netzwerk. Es bewertet die
protokollierten Antworten erneut. Neue Modellantworten können abweichen.
Bei späteren Codeänderungen lässt sich der Veröffentlichungsstand auschecken.

[Fälle](data/portfolio.json) · [Erster Lauf](data/portfolio-live.jsonl) ·
[Zweiter Lauf](data/portfolio-reverse.jsonl) · [Alle 600 Ergebnisse](data/cases.csv) ·
[Tokens und Intervalle](data/summary.json)
