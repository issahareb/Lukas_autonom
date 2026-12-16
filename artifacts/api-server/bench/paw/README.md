# PawBench v1.0 mit L.U.K.A.S.

Referenz ist [AgentScope PawBench, Stand 0f794a8](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f).
Die veröffentlichten 27 Einreichungen sind aggregierte Ergebnisse. Ein
Durchschnitt über alle Modelle würde Modell- und Agenteneffekte mischen.
Nur bei qwen3.7-max melden alle drei Agenten null fehlende Aufgaben und
null Aufgabenfehler. Hermes erreicht 72,29, OpenClaw 72,50 und QwenPaw
77,65 Punkte von 100. Diese Werte betreffen den gesamten Aufgabensatz.

Vom Repository-Stamm mit separatem offiziellen Checkout in PAWBENCH ausführen.

```sh
python3 artifacts/api-server/bench/paw/vergleich.py "$PAWBENCH" > vergleich.csv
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

Für eine Wiederholung eine neue lokale Datenbank mit Präfix qa_ erstellen
und DATABASE_URL dafür setzen. Der Adapter erwartet eine lokale kompatible
Modell-API und eine Installation mit npm ci. Das Ergebnisverzeichnis muss
neu sein. Nach dem Lauf die eigene Wegwerfdatenbank entfernen.

```sh
npm run db:deploy
export LUKAS_LOCAL_BASE_URL=http://127.0.0.1:19092/v1
export PAW_MODEL=qwen3-0.6b
TZ=UTC python3 artifacts/api-server/bench/paw/pilot.py "$PAWBENCH" ./paw-result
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

Der Vorabtest liefert bei fehlenden Eingaben Exitcode 2. Die automatische Teilwertung läuft mit dem Originalcode aus dem fixierten Git-Objekt, einem einzelnen Aufgabenblatt, Ereignissen und Arbeitsdateien im flüchtigen Container. Keine Host-Mounts, kein Netzwerk, kein Richter. Die zwei früheren Aufgaben bleiben ein separater technischer Test. Die erweiterte Werkzeugauswahl und das Ereignisformat verändern die Versuchsbedingungen. Der Adapter erfasst Werkzeugaufrufe und Abschlussantwort, bislang keine vollständigen Zwischenantworten. Nur kontrollierte, exklusive QA-Verzeichnisse verwenden.
