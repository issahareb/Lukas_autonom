# PawBench – Vorregistrierung, 15.12.2026

[Referenzstand](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f) · [Einreichungen](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f/submissions) · [Auswertung](https://github.com/agentscope-ai/PawBench/blob/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f/pawbench/grader.py)

Der Lauf pawbench-4models-opusjudge-20260529 enthält 27 Einreichungen für neun Modelle. Die drei Einreichungen mit qwen3.7-max melden je 150/150, null fehlende Aufgaben und null Fehler. Hermes 72,29, OpenClaw 72,50 und QwenPaw 77,65 Punkte von 100. Die README nennt Claude Opus 4.6 als Richter. Anbieterroute, konkrete Versionen der Agenten, Systemprompts, Wiederholungen und Kosten sind für einen identischen Nachlauf noch nicht ausreichend belegt. Die Aggregatwerte wurden aus Git gelesen, keine unabhängige Neuauswertung der Antworten.

150 Aufgaben, davon 129 geschlossen, 21 offen. 15 automatisch, 15 durch den Richter und 120 hybrid bewertet. Hybrid kombiniert Aufgabengewichte. Bei automatischer Teilwertung unter 0,75 kann der Richteranteil entfallen, mit Ausnahmen für bestimmte API-Fehler. Den offiziellen Grader im getrennten Prüfcontainer einsetzen.

## Reproduktion und Trennung

Mit Python 3 und PyYAML aus dem Projektstamm, separater offizieller Git-Checkout in PAWBENCH.

```sh
python3 -B artifacts/api-server/bench/paw/comparison.py "$PAWBENCH"
python3 -B artifacts/api-server/bench/paw/manifest.py "$PAWBENCH" | sha256sum
```

Zweimal gleicher SHA-256 `0d92b4d257d91fc826f9898eec24ea99416fff4055c42b8db477e9ed167f2917`. Die Auswahl blieb bei umgekehrter Eingabereihenfolge identisch. Bei allen 150 Dateien unterscheidet sich das vierstellige Dateipräfix vom Anfang der internen Aufgaben-ID. Beide Schlüssel getrennt halten. Die Auswahl nutzt ausschließlich Metadaten und Dateihashes. Der Agent erhält keinen Checkout, keine Prüfregeln und kein Manifest.

- Frühere Entwicklung nach Dateipräfix T033 und T054. Historische lokale Vorversuche 0,167 und 0 mit Qwen3-0.6B, nur Textdateiwerkzeug. T033 wurde auch bei der Metadatenprüfung angeschnitten. Ursachen für die Teilwerte sind ohne vollständige Ablaufspur ungeklärt.
- Pilot T008, T015, T031, T040, T066, T080, T089, T104, T111, T118, T130, T137, T142, T143, T146. Zehn Szenariogruppen, L1/L2/L3 jeweils 1/3/11, geschlossen/offen 13/2, hybrid/automatisch/Richter 12/2/1. Die Auswahl bevorzugt noch wenig vertretene Gruppen innerhalb der Quoten, mit SHA-256 als Tie-Breaker.
- 133 Aufgaben für unabhängige Validierung reserviert. Für sie wurden hier nur Metadaten und Hashes verarbeitet. Frühere Einsicht anderer Entwickler lässt sich nicht ausschließen. Im Vollbericht den Entwicklungsanteil getrennt ausweisen.

## Lauf- und Kostenentscheidung

Das Manifest ist ausführbar, der vollständige Adapter fehlt. pilot.py ist nur für zwei vorher geprüfte Dateien ausgelegt, startet je Aufgabe eine frische QA-Datenbank und führt automatische Prüfungen im separaten Rootless-Container aus. Keinesfalls auf beliebige Aufgaben erweitern. Benötigt werden getrennte Wegwerf-Umgebungen für Agent, Werkzeuge und Richter, pro Aufgabe eigener Speicher und Datenbank, begrenzte Netzziele, keine echten Kundenkonten, ein externer Budgetzähler sowie atomare Checkpoints pro Revision, Konfiguration und Aufgabenhash. Unklare externe Effekte nach Abbruch vor erneutem Versuch abgleichen. Auch die 133 reservierten Aufgaben dürfen vor dem Freeze keine Optimierung beeinflussen.

Die Summe der konfigurierten Aufgabenzeitlimits beträgt 8820 Sekunden im Pilot und 92460 Sekunden gesamt, seriell 2 h 27 min und 25 h 41 min. Rüstzeit, Bewertung und Wiederholungen kommen hinzu. Kein gemessener Durchsatz. Vor Parallelbetrieb CPU, RSS, I/O und Rate Limits in Einzel- und Zweierläufen vergleichen.

Rechenbeispiel, keine Messung oder Ausgabenfreigabe. Bei angenommenen 50000 Eingabe- und 5000 Ausgabetokens kumuliert pro Agentenaufgabe sowie 10000 und 1000 je Richterfall ergeben sich für 15 Agentenläufe und 13 Richterfälle rund 1,44 USD plus 0,98 USD. Basis je Million Tokens 1,475/4,425 und 5/25 USD. Providerabhängige Preise, Zusatzwerkzeuge, Cache, Wiederholungen und Serverstunden können den Betrag ändern. Der Hetzner-Stundensatz ist unbekannt. Ein erzwingbares maximales finanzielles Risiko fehlt, daher kein Start. [Agentenpreis](https://openrouter.ai/qwen/qwen3.7-max) · [Richterpreis](https://platform.claude.com/docs/en/about-claude/pricing)

## Technische Vergleichspunkte

- Hermes dokumentiert sperrbare Skills und trennt dauerhaftes Faktenwissen von bedarfsweise geladenen Abläufen. Für L.U.K.A.S. sind Sperren, Versionen und Rücknahme gelernter Verfahren relevant. [Hermes Skills](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/skills.md)
- OpenClaw zeigt tatsächlich verfügbare Werkzeuge pro Sitzung. L.U.K.A.S. sollte die effektiven Berechtigungen einschließlich aktueller Quellfreigaben sichtbar machen. [OpenClaw](https://docs.openclaw.ai/slash-commands)
- QwenPaw dokumentiert Zeitpläne und agentenspezifischen Import. L.U.K.A.S. braucht belegbare Herkunft und kontrollierte Freigabe übernommener Inhalte. [QwenPaw](https://github.com/agentscope-ai/QwenPaw/blob/main/website/public/docs/console.en.md)

Kein eigener Vergleichslauf und kein Nachweis eines Leistungsvorsprungs. WildClawBench ist als zusätzliche Prüfung offen. Wegen Überschneidungen der Aufgabensammlungen vorab Duplikate prüfen.

## Eingabeprüfung und Isolation vom 16.12.2026

Der offizielle Loader las alle 150 Aufgaben aus dem Git-Archiv. 1049 von 1067 erwarteten Dateien waren verfügbar. 18 fehlten bei T077, T079, T082, T083, T087, T088, T090, T091, T092, T096, T099, T101, T102, T103 und T104. T104 bleibt im Pilot. Die Eingaben wurden technisch verarbeitet, ohne Lösungen zur Agentenoptimierung auszuwerten. Vor einem Vergleich muss die Herkunft der fehlenden Dateien geklärt sein. Ein Überspringen würde die Bedingungen verändern.

Der getrennte Grader nutzt das versionsgebundene Basisimage und fixierte Paketversionen in Grader.Dockerfile. Die automatischen Prüfungen von T033 und T054 lieferten bei leerem Verlauf und leerem Arbeitsbereich ein bzw. sechs Kriterien. Das ist ein Funktionstest des Prüfers. Keine Agentenleistung gemessen. Die Laufzeitumgebung erzwingt 1 CPU, 1 GiB RAM, 64 Prozesse, 384 MiB temporären Speicher und eine Zeitgrenze. Keine Host-Mounts oder Netzwerkfreigabe. Der automatische Teil nutzt die interne Schnittstelle der fixierten Revision. Richter und kombinierte Wertung wurden nicht gestartet. Der Standardrichter in grader.py weicht von der veröffentlichten Vergleichskonfiguration ab. Vor einem Lauf explizit festlegen und verifizieren.

Für die Zeitplanung bei einem Worker und angenommenen 50 Prozent der Aufgabenzeitlimits, je 30 Sekunden Einrichtung und 60 Sekunden pro Richterfall ergeben sich 4410 + 450 + 780 = 5640 Sekunden oder 94 Minuten. Bei voller Ausschöpfung der Aufgabenzeitlimits und gleichen Zusatzzeiten wären es 167,5 Minuten. Keine Obergrenze für Wiederholungen. Bei der oben angenommenen Nutzung wären es insgesamt 2,413125 USD vor Serverkosten. Derzeit ist der bezahlte Pfad gesperrt. Durchsatz, tatsächlicher Tarif, individuelle Kontingente und Kosten je Erfolg bleiben ungemessen.


## Technischer Entwicklungslauf mit echter lokaler Inferenz

[Messdaten](../../artifacts/api-server/bench/paw/results/development-2026-12-16.json) · [Reproduktion](../../artifacts/api-server/bench/paw/README.md) · Laufzeitstand d15cda7

Die offizielle Bereitstellung aus dem fixierten Archiv erzeugte für 135 vollständige Aufgaben je einen privaten Arbeitsbereich. 714 Dateien und alle zugehörigen Prompts wurden nach dem Schreiben geprüft. Die 335 vorhandenen Dateien der 15 unvollständigen Aufgaben sind nur im Inventar berücksichtigt. Keine automatische Ableitung der Lösbarkeit aus dieser Eingabeprüfung.

| Entwicklungsfall | Automatische Wertung | Runden | Werkzeuge / Fehler | Eingabe / Ausgabe in Tokens | Agent / insgesamt in Sekunden |
| --- | --- | --- | --- | --- | --- |
| T033 | 1,0 | 2 | 3 / 2 | 1404 / 384 | 6,587 / 13,021 |
| T054 | 0 von 6 Kriterien | 2 | 1 / 0 | 965 / 122 | 2,753 / 8,837 |

Lokale Inferenz mit Qwen3-0.6B Q8_0, llama.cpp b13344, 8192 Kontext, acht Threads, Seed 42, Temperatur 0, Reasoning aus. Getrennte Datenbanken und Modellprozesse. Keine bezahlten Aufrufe. Die Zeiten pro Aufgabe schließen Start und Bewertung ein, die gemeinsame Initialisierung fehlt. Die systemd-Einheit meldete 1,2 GiB Spitzenbelegung ohne separate Docker-Prüfer. Keine Hochrechnung auf den offiziellen Pilot.

Bei T033 scheiterten Auflistung und Lesen vor dem erfolgreichen Schreiben einer JSON-Datei. Der ursprüngliche Stand erzielte 0,167. Die Versuchsbedingungen haben sich unter anderem bei Werkzeugangebot, Prompt und Ereignisformat geändert. Keine kausale Zuordnung. Bei T054 entstand eine 117-Byte-Datei ohne Terminblock. Dateischreiben und korrekter Dateiinhalt sind getrennte Erfolgskriterien. Beide Entwicklungsaufgaben wurden eingesehen. Aus diesen Fällen keine Sonderregeln oder Einzelprompts ableiten.

Der erste Versuch scheiterte nach der Inferenz an der fehlenden Docker-Kontextkonfiguration im Hintergrunddienst. Danach lief die automatische Bewertung in drei lokalen Durchgängen mit übereinstimmenden Einzelwerten. Seit 31ce59d trennt ein atomarer Prüfpunkt Inferenz und Bewertung. Geprüft wurden eine erneute Bewertung ohne Modell, die Sperre gegen parallele Ausführung, das Überspringen vollständiger Aufgaben und die Zurückweisung geänderter Artefakte. Keine beweissichere Signatur gegen Manipulation durch den lokalen Nutzer. Die Hostprozesse sind für kontrollierte lokale Werkzeuge vorgesehen. Für fremden Code bleiben isolierte Ausführungsumgebungen erforderlich.

## Entwicklungslauf 648a3c1 mit Formatprüfung

[Vergleichsdaten](../../artifacts/api-server/bench/paw/results/validation-development-648a3c1.json) · [Frühere Messung](../../artifacts/api-server/bench/paw/results/development-2026-12-16.json)

Derselbe lokale Modellstand, Kontext, Seed und Aufgabenbestand. Die Unterschiede betreffen mehrere Änderungen an Laufzeit und Werkzeugen. Darum keine isolierte Kausalbehauptung. Die Agenten erhielten keine Bewertungslogik, aufgabenspezifischen Hinweise oder Musterlösungen. Es sind wiederverwendete Entwicklungsfälle. Die erneute isolierte Bewertung ohne weitere Inferenz ergab übereinstimmende Resultate.

| Fall | Automatische Wertung | Eingabe + Ausgabe vorher | Eingabe + Ausgabe jetzt | Modellrunden | Dateien jetzt | Gesamtzeit |
| --- | --- | --- | --- | --- | --- | --- |
| T033 | 1,0 | 1404 + 384 | 1404 + 384 | 2 | 1 | 13,056 s |
| T054 | 0 von 6 | 965 + 122 | 2507 + 307 | 4 | 0 | 13,973 s |

T033 hatte wieder zwei erfolglose Leseversuche. T054 erzeugte dieselben fehlerhaften Daten dreimal. Der erste Aufruf meldete das Formatproblem. Die anderen beiden wurden anhand der bereits abgewiesenen Eingabe vor einer weiteren Formatprüfung gestoppt. Eine geänderte Datei hätte das Werkzeug angenommen, sofern sie die Prüfungen erfüllt. Die ungültige Datei gelangte nicht in die Ausgabe. Die Zahl der Modellrunden und der Verbrauch stiegen. Keine Verbesserung der Lösungsrate. Weitere Versuche sollten die selbstständige Korrektur an neuen, getrennten Aufgaben messen.

Der gemeinsame Kern prüft kleine Textdateien in file-validation.ts. Eingebunden ist derzeit das Dateisystemwerkzeug des lokalen Adapters. Getestet wurden JSON, JSONL/NDJSON, XML, SVG, CSV, TSV und ein Teil von [iCalendar nach RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.4). Nur strukturelle Prüfung. Die Korrektheit von Terminen, Zahlen, Adressaten oder Tabelleninhalten folgt daraus nicht. Ein isolierter Test zeigte vor der Änderung, dass ungültiges JSON gültige Daten ersetzte. Jetzt bleibt die letzte gültige Fassung erhalten.

## Wiederholte Fehlversuche im Stand 487f542

[Messdaten](../../artifacts/api-server/bench/paw/results/retries-development-487f542.json) und [vorheriger Lauf](../../artifacts/api-server/bench/paw/results/validation-development-648a3c1.json). Die gespeicherten Laufparameter einschließlich der Prüfer-, Modell- und Programmkennungen stimmen bis auf den Git-Baum überein. Je ein lokaler Entwicklungsdurchlauf, keine Aussage über den unabhängigen Pilot.

| Fall | Runden vorher / jetzt | Eingabe + Ausgabe jetzt | Zeit inklusive Einrichtung und Prüfung | Wertung vorher / jetzt |
| --- | --- | --- | --- | --- |
| T033 | 2 / 2 | 1404 + 384 | 12,881 s | 1,0 / 1,0 |
| T054 | 4 / 3 | 1727 + 175 | 10,777 s | 0 von 6 / 0 von 6 |

Bei T054 stellte das Modell nach zwei ungültigen Schreibversuchen keinen dritten Werkzeugantrag. Der Verbrauch sank von 2814 auf 1902 Tokens. Keine gültige Datei erzeugt. Eine erfolgreiche selbstständige Korrektur ist für diesen Fall nicht nachgewiesen. Die Sperre gegen einen dritten Aufruf und die Annahme geänderter Parameter wurden getrennt über kontrollierte Modellantworten getestet. Die unabhängige Neuauswertung der gespeicherten Ausgaben lieferte dieselben Werte.

## Dateiwerkzeuge und Wiederanlauf am 16.12.2026

[Messdaten der fünf Varianten](../../artifacts/api-server/bench/paw/results/files-development-970c670.json). Je zehn selbst erstellte Entwicklungsfälle mit identischen Aufgaben, lokalem Modell, getrenntem PostgreSQL und gemeinsamem Agentenkern. Ein Durchlauf pro Variante. Keine unabhängige Validierung und keine Hochrechnung auf PawBench. Ab a81de15 gelten strengere Prüfungen für Kopien, doppelte JSON-Schlüssel und leere JSONL-Zeilen. Die Tabellenwerte für T033 und T054 stammen aus separaten Läufen mit dem isolierten automatischen Prüfer.

| Commit | Dateien korrekt | Aufrufe / Fehler | Tokens | T033 | T054 |
|---|---:|---:|---:|---:|---:|
| f15c2be | 3/10 | 17 / 8 | 11820 | – | – |
| 7b59f24 | 3/10 | 15 / 4 | 16140 | – | – |
| a81de15 | 4/10 | 11 / 0 | 13838 | 0,667 | 0/6 |
| 31e8fb1 | 3/10 | 11 / 2 | 11252 | 0,333 | 0/6 |
| 970c670 | 4/10 | 14 / 4 | 11548 | 1,0 | 0/6 |

Die vier letzten Erfolge waren Text, Unicode, Zahlenarray und bytegenaue Kopie. Objekt, Tabelle, JSONL und Änderung einer JSON-Datei hatten falschen Inhalt. Bei der Tabelle mit eingebettetem Komma und der Summenaufgabe fehlte die Ausgabe. Die Zahl der Werkzeugfehler allein taugt nicht als Erfolgskriterium. Parallele Durchläufe und verschiedene Auslastung schließen belastbare Zeitvergleiche aus.

Die Werkzeugauswahl des lokalen Adapters bietet das Kopierwerkzeug bei erkennbarer Kopierabsicht und strukturierte Ausgabe für CSV, TSV, JSONL und NDJSON an. Bei JSON bleibt der normale Schreibweg aktiv, weil das zusätzliche Schema den Datentyp der Ausgabe beeinflusste. Auswahl per Textmuster kann Absichten übersehen. Diese Integration ist auf den Adapter begrenzt. Die Formatprüfung und Serialisierung liegen im gemeinsamen Kern.

Reproduktion ab Projektwurzel mit den lokalen Laufzeitvariablen aus dem Adapter. Pro Git-Baum separates privates Ausgabeverzeichnis außerhalb des Projekts verwenden.

```bash
p=artifacts/api-server/bench/paw
node_modules/.bin/tsx "$p/workspace.test.ts"
python3 -B -m unittest discover -s "$p" -p 'test_*.py'
"$p/run-local.sh" . "$HOME/lukas-qa/files-$(git rev-parse --short HEAD)" files
python3 -B "$p/audit_inputs.py" "$PAW_REPO"
```

Der Eingabeaudit meldet bei fehlenden Dateien Exitcode 1. Im gesamten Git-Baum 0f794a8 existiert für keine der 18 fehlenden Eingaben ein gleicher Basisname bei ignorierter Großschreibung. 13 Logdateien, 2 JSON-Dateien, 1 CSV-Datei und 2 weitere fehlen. Keine Substitution. Der erneute Vorlauf per prepare.py prüfte 150 Aufgaben und bestätigte 135 vollständige Arbeitsverzeichnisse. Beim zweiten Start wurden alle 150 Prüfpunkte wiederverwendet, einschließlich der dokumentierten Sperren.

Die Prüfpunktroutine synchronisiert nach dem atomaren Austausch auch das Verzeichnis. Mit kontrollierten Fehlern beim Synchronisieren der Datei und Umbenennen blieb der vorherige Stand lesbar. Ein realer Stromausfall wurde nicht getestet. Der lokale Lauf 970c670 bestand die Sperrprüfung, Neubewertung aus gespeicherten Artefakten und Erkennung nachträglicher Dateiänderungen. Ein erneuter Start der Dateisuite ließ den vollständigen Bericht unverändert.

## Datensatzexport und Eingabeprüfung

[Messdaten](../../artifacts/api-server/bench/paw/results/records-development-91f897a.json). Die Dateisuite mit 91f897a nutzte dieselben zehn Aufgaben, dieselbe Prüfung und dieselben protokollierten Laufzeitkomponenten wie 970c670. Nur der Fall mit einem Komma innerhalb eines CSV-Feldes wechselte von fehlender Ausgabe zu bestanden. Das Modell übergab eine Liste von Objekten. Der Export übernimmt die Spaltenreihenfolge des ersten Objekts, prüft alle weiteren Schlüsselmengen und maskiert Trennzeichen. Zusätzliche oder fehlende Felder stoppen den Schreibvorgang. 5 von 10 bestanden, 14 Aufrufe, 3 Werkzeugfehler, 11516 Tokens. Die Summenaufgabe blieb ohne Datei. Objekt, Tabelle, JSONL und JSON-Änderung enthielten falsche Werte. Die Aufgaben wurden zur Entwicklung verwendet. Eine Übertragung auf unbekannte Aufgaben ist unbewiesen.

Nach der gemeinsamen JSON-Prüfung mit ff08a94 wurden die beiden bekannten PawBench-Entwicklungsfälle erneut ausgeführt. T033 erreichte 1,0 trotz zweier fehlgeschlagener Werkzeugaufrufe. T054 blieb bei 0 von 6 ohne gültige Kalenderdatei. Sperre gegen parallele Ausführung, erneute isolierte Bewertung, Überspringen abgeschlossener Fälle und Erkennung veränderter Artefakte bestanden. Die Zehnersuite wurde auf 91f897a gemessen. Keine offiziellen Vergleichspunkte abgeleitet.
