# PawBench v1.0 mit L.U.K.A.S.

Referenz ist [AgentScope PawBench, Stand 0f794a8](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f).
Die veröffentlichten 27 Einreichungen sind aggregierte Ergebnisse. Ein
Durchschnitt über alle Modelle würde Modell- und Agenteneffekte mischen.
Nur bei qwen3.7-max melden alle drei Agenten null fehlende Aufgaben und
null Aufgabenfehler. Hermes erreicht 72,29, OpenClaw 72,50 und QwenPaw
77,65 Punkte von 100. Diese Werte betreffen den gesamten Aufgabensatz.

Vom Repository-Stamm mit separatem offiziellen Checkout in PAWBENCH ausführen.

```sh
python3 artifacts/api-server/bench/paw/comparison.py "$PAWBENCH" > vergleich.csv
```

## Technischer Pilot vom 15. Dezember 2026

Zwei geschlossene Aufgaben mit rein automatischer Prüfung. Eigene
Arbeitsverzeichnisse, lokales PostgreSQL in einer neuen Testdatenbank,
runLukasTurn mit einem auf Textdateien beschränkten Werkzeug, höchstens
sechs Werkzeugrunden. Nur die Aufgabenstellung gelangt zum Modell. Der
Adapter prüft die SHA-256-Summen beider Aufgabendateien vor Verwendung der
geprüften Originalauswertung. Keine fremden Prüfskripte ergänzen, ohne sie
zuvor zu prüfen. Keine Kalender-, E-Mail- oder Kundensysteme anschließen.

Lokal getestet mit llama.cpp b13344, Qwen3-0.6B Q8_0, Kontext 8192,
Temperatur 0, Reasoning aus. Die Ergebnisse der ersten Versuche stehen
unter results. T033 erzeugte eine Datei und erhielt 0,167 von 1.
T054 erzeugte keine Datei und erhielt für alle sechs Kriterien null.
Dies ist kein öffentlicher Ranglistenlauf. Weder das Modell noch der
Werkzeugumfang entsprechen dem vollständigen Vergleich.

## Reproduktion des lokalen Entwicklungslaufs vom 16. Dezember

Voraussetzungen sind ein sauberer Checkout, installierte Projektabhängigkeiten, Python 3.12 mit PyYAML, PostgreSQL 17 mit initdb, llama.cpp b13344, die [lokalen Modellgewichte](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/tree/23749fefcc72300e3a2ad315e1317431b06b590a) und das unten beschriebene Prüferimage. Der lokale Server benötigt die Datei Qwen3-0.6B-Q8_0.gguf mit dem in local_model.py festgelegten SHA-256. PAW_GGUF verweist auf diese Datei, PAW_LLAMA_SERVER auf das ausführbare Programm und PAW_PG_BIN auf das PostgreSQL-Binärverzeichnis. Alle Pfade außerhalb des Checkouts halten.

Pro Aufgabe starten ein leerer PostgreSQL-Cluster auf einem privaten Unix-Socket und ein lokaler Modellprozess mit einmaligem Schlüssel. Die Umgebung übernimmt keine Produktivdatenbank oder Providerzugänge. Nur die beiden früheren Entwicklungsfälle sind zur Inferenz freigeschaltet. Die Ausgabeverzeichnisse enthalten private Rohdaten und gehören nicht in Git.

```sh
dir="$HOME/lukas-qa/entwicklung-01"
artifacts/api-server/bench/paw/run-local.sh "$PAWBENCH" "$dir"
```

Der Start über systemd benötigt einen laufenden Benutzermanager mit Linger, lokalen Docker-Kontext und delegierten Controllern. Die Einheit erhält 6 GiB RAM, maximal neun CPU-Kerne, 256 Prozesse und 1100 Sekunden. Der Prüfer hat eigene Grenzen außerhalb der Einheit. Ein identischer Aufruf setzt den Lauf auf derselben Git-Baumversion fort. Ein Wechsel von Binärdateien, Image-ID oder Baum erfordert ein neues Ausgabeverzeichnis. Nur die atomar gespeicherten Aufgabenergebnisse sind wiederverwendbar. Bei Abbruch mitten im Modellaufruf muss die lokale Aufgabe erneut beginnen.

Nach dem Abschluss in derselben Version die gespeicherten Nachweise in einer privaten Kopie mit echtem Prüfer testen. Der Test blockiert jeden neuen Inferenzaufruf.

```sh
python3 -B artifacts/api-server/bench/paw/check_recovery.py "$PAWBENCH" "$dir"
```

Für den Vollvergleich müssen die weiteren Aufgaben mit ihren Dateien,
multimodalen Fähigkeiten, Internet- und Dienstzugängen im offiziellen
Container-Harness unterstützt werden. Modellversion, Bewertungsmodell,
Kostenlimit und Werkzeugrechte vorab dokumentieren. Unvollständige Läufe
getrennt ausweisen. Keine einzelnen misslungenen Aufgaben für das Ergebnis ersetzen.

## Isolierte automatische Prüfung ab 16. Dezember

Aus dem Repository-Stamm mit aktivem Rootless-Kontext und delegierten CPU-, RAM- und PID-Controllern vor pilot.py ausführen.

```sh
docker --context lukas-rootless build -t lukas-paw-grader:v1 - < artifacts/api-server/bench/paw/Grader.Dockerfile
node_modules/.bin/tsx artifacts/api-server/bench/paw/workspace.test.ts
python3 -B artifacts/api-server/bench/paw/prepare.py "$PAWBENCH" "$HOME/paw-checkpoints"
```

Der Vorabtest liefert bei fehlenden Eingaben Exitcode 2. Die automatische Teilwertung läuft mit dem Originalcode aus dem fixierten Git-Objekt, einem einzelnen Aufgabenblatt, Ereignissen und Arbeitsdateien im flüchtigen Container. Keine Host-Mounts, kein Netzwerk, kein Richter. Die zwei früheren Aufgaben bleiben ein separater technischer Test. Die erweiterte Werkzeugauswahl und das Ereignisformat verändern die Versuchsbedingungen. Der Adapter übermittelt sichtbare Modellrunden, Werkzeugkennungen, Antworten und Fehler. Interne Denkspuren und Systemprompts bleiben ausgeschlossen. Nur kontrollierte, exklusive QA-Verzeichnisse verwenden.
