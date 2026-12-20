# L.U.K.A.S.

[English](README.md) · Deutsch

L.U.K.A.S. ist ein selbst gehosteter KI-Agent für wiederkehrende Aufgaben.
Du gibst ihm ein Ziel, verbindest ein Modell und legst fest, welche Aktionen
du freigeben willst. Im Dashboard siehst du die erledigten Schritte, die Kosten
und die Entscheidungen, die noch bei dir liegen.

> **Beispiel** · „Gleiche jeden Montag offene Anfragen mit unserer Preisliste ab.
> Entwirf Antworten, markiere fehlende Preise und warte vor jeder E-Mail auf meine Freigabe.“

[Installation](#betrieb) · [Funktionen](#was-er-kann) · [Ergebnisse](#wie-hier-geprüft-wird) · [Unabhängige Prüfung](#unabhängige-prüfung) · [Grenzen](#aktuelle-grenzen)

## Betrieb

**Du möchtest die Ergebnisse nachrechnen?** [Prüfe die öffentlichen Daten](#wie-hier-geprüft-wird)
direkt im Repository. Dafür brauchst du weder eine Installation von L.U.K.A.S. noch ein Modell.

Lade [install.sh](https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh)
auf einen privaten Linux-Rechner oder nutze die [Datei im Projektordner](install.sh).
Prüfe sie und starte sie aus ihrem Verzeichnis. Sie kann Docker installieren,
PostgreSQL starten und Zugangsdaten anlegen. Starte unter macOS zuerst Docker
Desktop. Unter Windows nutze [WSL 2 mit Docker-Integration](https://docs.docker.com/desktop/features/wsl/).

```bash
bash install.sh
```

1. Öffne die angezeigte Dashboard-Adresse und verwahre den ersten Anmeldetoken sicher.
2. Wähle Deutsch, Englisch oder die automatische Sprachauswahl. Das Gedächtnis ist bei einer Neuinstallation leer.
3. [Prüfe Datenflüsse und Kostengrenzen](#aktuelle-grenzen), bevor du einen Anbieter
   verbindest. Beginne mit einer erfundenen Anfrage. Prüfe die Freigaben vor dem ersten echten E-Mail-Versand.

[Manuelle Einrichtung, Updates und Rückkehr zur vorherigen Version](docs/operations/README.de.md) · [Offline entwickeln](docs/engineering/OFFLINE-REVIEW.de.md) · [Konfiguration](.env.example)

## Was er kann

- **Aufträge weiterverfolgen.** Plane Ziele, greife auf frühere Entscheidungen in
  PostgreSQL zurück und setze unterbrochene Arbeit ab einem Kontrollpunkt fort.
  Bei einer externen Aktion mit unklarem Ausgang kann vor dem nächsten Versuch eine Entscheidung nötig sein.
- **Werkzeuge einsetzen.** L.U.K.A.S. liest Dokumente, recherchiert im Web,
  beauftragt spezialisierte Agenten, führt Code in einer eingerichteten Sandbox
  aus und entwirft Antworten. Die [Berechtigungsprüfung](artifacts/api-server/src/lib/policy.ts)
  erfolgt vor der Ausführung. Das Dashboard enthält einen Not-Stopp.
- **Im Team arbeiten.** [Enterprise](services/enterprise/README.md) ist eine
  separate Testversion mit Rollen, Dokumentenrechten und einer Installation je
  Kunde. Standardmäßig gelten 40 Aufträge pro Tag, 10 pro Person und 3 gleichzeitige
  Aufträge. Ein Kontolimit lässt sich separat einstellen.

[Funktionen und Quellcode](docs/operations/README.de.md#funktionen) · [Architektur](docs/ARCHITEKTUR.md) · [Dokumentation](docs/README.md)

## Wie hier geprüft wird

**Die Messungen stammen vom Projekt. Eine unabhängige Wiederholung steht aus.**
Mit Python 3.11 oder neuer kannst du im Projektordner beide READMEs prüfen und
die veröffentlichten Tabellen nachrechnen. Das geht offline, ohne API-Schlüssel,
Docker oder Modellaufrufe.

```sh
python3 scripts/check_docs.py
```

[Aussagekraft der Prüfung](docs/benchmarks/README.md) · [Anfrage zur unabhängigen Auswertung](https://github.com/TokenRhythm/claw-swe-bench/issues/5)

### Claw-SWE-Bench

**Ein Lauf mit festem `xhigh`** und DeepSeek V4.1 Flash über OpenRouter
am 19. Dezember 2026. Alle drei Zeilen beschreiben dieselben 350 Versuche.
Maßgeblich ist die ursprüngliche Bewertung. Drei fehlende Patches zählen dort
als ungelöst.

<!-- results:claw -->
| Auswertung desselben Laufs | Gelöst | Quote |
|---|---:|---:|
| Ursprüngliche Bewertung | **270/350** | **77,1 %** |
| Unveränderte Patches nachgeprüft | 277/350 | 79,1 % |
| Ergänzende Auswertung | 282/350 | 80,6 % |

Korrigierte Testbedingungen ergaben 7 weitere Treffer. Die ergänzende Zeile
berücksichtigt zusätzlich 2 Auslesefehler und 3 wiederhergestellte Patches.
Die [350 Einzelwerte](docs/benchmarks/claw-swe-xhigh-2026-12-19/results.csv)
sind öffentlich. Patches, Dialoge und Testprotokolle sind privat. Damit lassen
sich die Summen nachrechnen. Für eine eigenständige Bewertung der Patches fehlen Unterlagen.

OpenRouter meldete **16,07 USD**. Die gemeinsame Tokenformel ergibt **24,37 USD**
für denselben Lauf. Beide Beträge schließen die Infrastruktur aus.
[Verfahren, Änderungen und Kosten](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md)

**Früherer adaptiver Lauf** · Fehlendes Guthaben führte zu Wiederholungen.
Nur die Summen sind erhalten. Mit dem gemieteten
Server wurden die Einzelnachweise gelöscht. [Verlauf](artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md)

<!-- results:adaptive -->
| Stand | Gelöst | Quote |
|---|---:|---:|
| Erster Durchgang | 278/350 | 79,4 % |
| Nach 16 neuen Versuchen | 289/350 | 82,6 % |

Der [veröffentlichte Vergleich](https://claw-swe-bench.github.io/) mittelt 3 Läufe
mit festem `xhigh`. Für L.U.K.A.S. lässt sich daraus kein Rang ableiten. Die
[7/7 eigenen Python-Aufgaben](artifacts/api-server/bench/swe/eigene/ergebnis.md)
sind ein Funktionstest mit einsehbaren Tests und Lösungen.

### Grok 4.7

Simulierte Geschäftsentscheidungen. Die Ersparnis bezieht sich auf die
**API-Kosten je richtiger Antwort** gegenüber Grok mit eigenen Datenabrufen.
Die Kosten falscher Entscheidungen zählen mit.

<!-- results:grok -->
| Richtig | Lauf 1 | Lauf 2 |
|---|---:|---:|
| Grok | 196/200 | 82/90 |
| Vorabruf | 195/200 | 81/90 |
| L.U.K.A.S. | 196/200 | 80/90 |

**[Lauf 1](docs/benchmarks/grok-4.7/README.de.md)** prüfte 100 Fälle mit bekannten
Datensätzen zweimal. Die Aufrufe sanken von 600 auf 200. Die Ersparnis betrug
**28,0 %** gegenüber Grok und statistisch unsichere **2,66 %** gegenüber dem einfachen
Vorabruf. Die gesamte Bearbeitungszeit stieg um **5,6 %**.

**[Lauf 2](docs/benchmarks/grok-4.7-dynamic/README.md)** nutzte eine experimentelle
Erweiterung für dynamische Fälle. Nach einem Abbruch wurde ein neuer Durchgang
abgeschlossen. Über alle 90 Fälle lag Grok um 2 Treffer vorn. Pro richtiger Antwort
sparte L.U.K.A.S. **26,5 %** gegenüber Grok und statistisch unsichere **2,5 %**
gegenüber dem einfachen Vorabruf.

**Teilmenge aus Lauf 2** · Bei Auswahl oder Änderung erzielten Grok und L.U.K.A.S.
je **56/60** Treffer, der einfache Vorabruf **54/60**. Der vorab festgelegte
Hauptvergleich mit dem einfachen Vorabruf ergab eine statistisch unsichere
Ersparnis von **4,4 %**. Die **31,8 %** Ersparnis gegenüber Grok gelten nur für
diese Teilmenge. [Einzelentscheidungen](docs/benchmarks/grok-4.7-dynamic/decisions.csv)

### Zuverlässigkeit

[Drei parallele Prüfungen](docs/engineering/six-hour-checks/README.md) über 6 Stunden
umfassten Zugriffsrechte und 36 geplante Neustarts. Die 65.754 HTTP-Antworten
enthalten 22.823 erwartete Ablehnungen und Konflikte. Die [Beobachtungen](docs/engineering/six-hour-checks/observations.csv)
beruhen auf Testdaten. Verfügbarkeit im Betrieb, Spitzenlast und Wiederherstellung
nach Serververlust bleiben offen. [Testabdeckung und Gedächtnis](docs/benchmarks/README.md#engineering-checks)

## Unabhängige Prüfung

Ich entwickle L.U.K.A.S. mit einem iPhone 13 Pro Max in Cloud-Umgebungen und auf
gemieteten Servern. Ich habe keinen eigenen Rechner oder Server. Ich würde mich
freuen, wenn ein unabhängiges Team den [festgelegten Adapter](artifacts/api-server/bench/swe/claw/README.md)
testet und alle Ergebnisse einschließlich der Fehlschläge unter eigenem Namen veröffentlicht.

Das [Prüfprotokoll](docs/benchmarks/README.md#independent-run) beschreibt den Ablauf.
Ein Pilot mit `verified_mini_50` deckt nur Python ab. Für einen vollständigen Vergleich
braucht es 3 komplette Läufe mit festen Einstellungen. Echte Läufe erfordern ein separates Budget.

## Aktuelle Grenzen

- **Datenschutz.** Beim Selbsthosting betreibst du die Anwendung selbst. Externe
  Anbieter können Anfragen, Dokumente und Browserbilder erhalten. Mit
  `LUKAS_BROWSER_BILDER=aus` stoppst du die Bilder. Seitentext kann den Server weiterhin verlassen.
- **Fremdinhalte.** Für zuordenbare Chats und Aufträge speichert PostgreSQL
  eine befristete Markierung über Neustarts hinweg. Standardmäßig brauchen bestimmte
  Aktionen dann 30 Minuten lang eine zusätzliche Freigabe. In anderen Kontexten
  greift nur der Arbeitsspeicher. Eine lückenlose Herkunftshistorie fehlt.
- **Kosten.** Der tägliche Token-Stopp für autonome Arbeit ist standardmäßig aus.
  Richte vor unbeaufsichtigten Aufträgen [Ausgabengrenzen](docs/operations/README.de.md#vor-der-anbieterwahl)
  und Limits beim Anbieter ein. Modell- und Hostingkosten fallen getrennt an.
- **Absicherung.** Eine unabhängige Sicherheitsprüfung und eine Wiederherstellungsprobe
  mit der Produktionsdatenbank stehen aus. Nutze zur Erprobung Testdaten. [Sicherheitsrichtlinie](SECURITY.md) ·
  [Prüfung und Wiederherstellung](docs/engineering/INDEPENDENT-REVIEW.md)

## Lizenz

Entwickelt von **Issa Hareb** ([issahareb.me](https://issahareb.me)).
Für den eigenen Quellcode gilt [AGPL-3.0-only](LICENSE). Die Namensnennung nach
Abschnitt 7(b) ist gemäß [NOTICE](NOTICE) zu erhalten. Für Drittmaterial, Namen, Logos
und Medien gelten eigene Bedingungen, auch für [Manrope](artifacts/lukas-ui/public/fonts/OFL-Manrope.txt).

Einige technische Notizen, Bezeichner und Modellanweisungen sind weiterhin auf Deutsch.
[Mitwirken](CONTRIBUTING.md) · [Glossar](docs/GLOSSARY.md)
