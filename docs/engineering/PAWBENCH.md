# PawBench – Vorregistrierung, 15.12.2026

[Referenzstand](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f) · [Einreichungen](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f/submissions) · [Auswertung](https://github.com/agentscope-ai/PawBench/blob/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f/pawbench/grader.py)

Der Lauf pawbench-4models-opusjudge-20260529 enthält 27 Einreichungen für neun Modelle. Die drei Einreichungen mit qwen3.7-max melden je 150/150, null fehlende Aufgaben und null Fehler. Hermes 72,29, OpenClaw 72,50 und QwenPaw 77,65 Punkte von 100. Die README nennt Claude Opus 4.6 als Richter. Anbieterroute, konkrete Versionen der Agenten, Systemprompts, Wiederholungen und Kosten sind für einen identischen Nachlauf noch nicht ausreichend belegt. Die Aggregatwerte wurden aus Git gelesen, keine unabhängige Neuauswertung der Antworten.

150 Aufgaben, davon 129 geschlossen, 21 offen. 15 automatisch, 15 durch den Richter und 120 hybrid bewertet. Hybrid kombiniert Aufgabengewichte. Bei automatischer Teilwertung unter 0,75 kann der Richteranteil entfallen, mit Ausnahmen für bestimmte API-Fehler. Den offiziellen Grader im getrennten Prüfcontainer einsetzen.

## Reproduktion und Trennung

Mit Python 3 und PyYAML aus dem Projektstamm, separater offizieller Git-Checkout in PAWBENCH.

```sh
python3 -B artifacts/api-server/bench/paw/vergleich.py "$PAWBENCH"
python3 -B artifacts/api-server/bench/paw/manifest.py "$PAWBENCH" | sha256sum
```

Zweimal gleicher SHA-256 `0d92b4d257d91fc826f9898eec24ea99416fff4055c42b8db477e9ed167f2917`. Die Auswahl blieb bei umgekehrter Eingabereihenfolge identisch. Bei allen 150 Dateien unterscheidet sich das vierstellige Dateipräfix vom Anfang der internen Aufgaben-ID. Beide Schlüssel getrennt halten. Die Auswahl nutzt ausschließlich Metadaten und Dateihashes. Der Agent erhält keinen Checkout, keine Prüfregeln und kein Manifest.

- Frühere Entwicklung nach Dateipräfix T033 und T054. Historische lokale Vorversuche 0,167 und 0 mit Qwen3-0.6B, nur Textdateiwerkzeug. T033 wurde auch bei der Metadatenprüfung angeschnitten. Ursachen für die Teilwerte sind ohne vollständige Ablaufspur ungeklärt.
- Pilot T008, T015, T031, T040, T066, T080, T089, T104, T111, T118, T130, T137, T142, T143, T146. Zehn Szenariogruppen, L1/L2/L3 jeweils 1/3/11, geschlossen/offen 13/2, hybrid/automatisch/Richter 12/2/1. Die Auswahl bevorzugt noch wenig vertretene Gruppen innerhalb der Quoten, mit SHA-256 als Tie-Breaker.
- 133 Aufgaben für unabhängige Validierung reserviert. Für sie wurden hier nur Metadaten und Hashes verarbeitet. Frühere Einsicht anderer Entwickler lässt sich nicht ausschließen. Im Vollbericht den Entwicklungsanteil getrennt ausweisen.

## Lauf- und Kostenentscheidung

Das Manifest ist ausführbar, der vollständige Adapter fehlt. pilot.py ist nur für zwei vorher geprüfte Dateien ausgelegt, teilt eine QA-Datenbank zwischen Prozessen und führt geprüften Grader-Code im Elternprozess aus. Keinesfalls auf beliebige Aufgaben erweitern. Benötigt werden getrennte Wegwerf-Umgebungen für Agent, Werkzeuge und Richter, pro Aufgabe eigener Speicher und Datenbank, begrenzte Netzziele, keine echten Kundenkonten, ein externer Budgetzähler sowie atomare Checkpoints pro Revision, Konfiguration und Aufgabenhash. Unklare externe Effekte nach Abbruch vor erneutem Versuch abgleichen. Auch die 133 reservierten Aufgaben dürfen vor dem Freeze keine Optimierung beeinflussen.

Die Summe der konfigurierten Aufgabenzeitlimits beträgt 8820 Sekunden im Pilot und 92460 Sekunden gesamt, seriell 2 h 27 min und 25 h 41 min. Rüstzeit, Bewertung und Wiederholungen kommen hinzu. Kein gemessener Durchsatz. Vor Parallelbetrieb CPU, RSS, I/O und Rate Limits in Einzel- und Zweierläufen vergleichen.

Rechenbeispiel, keine Messung oder Ausgabenfreigabe. Bei angenommenen 50000 Eingabe- und 5000 Ausgabetokens kumuliert pro Agentenaufgabe sowie 10000 und 1000 je Richterfall ergeben sich für 15 Agentenläufe und 13 Richterfälle rund 1,44 USD plus 0,98 USD. Basis je Million Tokens 1,475/4,425 und 5/25 USD. Providerabhängige Preise, Zusatzwerkzeuge, Cache, Wiederholungen und Serverstunden können den Betrag ändern. Der Hetzner-Stundensatz ist unbekannt. Ein erzwingbares maximales finanzielles Risiko fehlt, daher kein Start. [Agentenpreis](https://openrouter.ai/qwen/qwen3.7-max) · [Richterpreis](https://platform.claude.com/docs/en/about-claude/pricing)

## Technische Vergleichspunkte

- Hermes dokumentiert sperrbare Skills und trennt dauerhaftes Faktenwissen von bedarfsweise geladenen Abläufen. Für L.U.K.A.S. sind Sperren, Versionen und Rücknahme gelernter Verfahren relevant. [Hermes Skills](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/skills.md)
- OpenClaw zeigt tatsächlich verfügbare Werkzeuge pro Sitzung. L.U.K.A.S. sollte die effektiven Berechtigungen einschließlich aktueller Quellfreigaben sichtbar machen. [OpenClaw](https://docs.openclaw.ai/slash-commands)
- QwenPaw dokumentiert Zeitpläne und agentenspezifischen Import. L.U.K.A.S. braucht belegbare Herkunft und kontrollierte Freigabe übernommener Inhalte. [QwenPaw](https://github.com/agentscope-ai/QwenPaw/blob/main/website/public/docs/console.en.md)

Kein eigener Vergleichslauf und kein Nachweis eines Leistungsvorsprungs. WildClawBench ist als zusätzliche Prüfung offen. Wegen Überschneidungen der Aufgabensammlungen vorab Duplikate prüfen.
