# Kosten, Qualität und reale Vergleichsläufe

## Vergleich aus bestehenden Messwerten

Die Auswertung erfolgt lokal. Keine der folgenden Dateien mit Nutzungsdaten gehört ins öffentliche Repository.

1. Je einen vollständigen JSON-Bericht aus `analyzeUsage` für Referenz und Kandidat verwenden. Eine Beobachtung pro Kanal, Aufgabenart, Serie, Fall und Abnahmekriterium. Gleiche Arbeitsumgebung, Berechtigungen, Eingabedaten und Tarifbasis verwenden. Abbrüche und erfolglose Aufgaben im Datensatz belassen.
2. Die fachliche Bewertung getrennt von der Modellauswahl vornehmen. Die lokale Bewertungsdatei enthält `usdPerEur`, `days`, `costBasis`, optional `reviewRouting` und `records`. Unter der jeweiligen Referenz-Auftrags-ID stehen `before` und `after`. Jede Seite enthält `root` (zugehörige Auftrags-ID), `fixture` (identische eindeutige Fallkennung), `task` (Routing-Aufgabenart), `profile`, `reviewed`, `synthetic`, `permissionViolations`, `cacheReadMicros`, `cacheWriteMicros`, `toolCalls`, `questions`, `lostContext`, `accuracy`, `completeness` und `autonomy`. Bedeutung der Messgrößen siehe [Vergleich](turn-efficiency.md). Unbekannte Beträge offenlassen. Keine Schätzwerte als Anbieterpreise eintragen.
3. `node scripts/prepare-reviewed-pairs.mjs alt.json neu.json bewertung.json > paare.json` ordnet die bestätigten Aufträge zu. Das Skript übernimmt die gemeldeten Modellkosten einschließlich untergeordneter Aufrufe. Es macht aus einer Fallserie keinen vollständigen Abrechnungstag.
4. `node scripts/compare-turn-efficiency.mjs paare.json` berechnet die Kennzahlen. Für das Routing nur separate Vergleichsreihen verwenden, bei denen ausschließlich das Modell wechselt. Unterschiedliche Softwarestände, Messperioden oder manuell ausgewählte Erfolge können die Aussage verzerren.

## Modellwahl

Nur die aggregierte Liste `routingEvidence` ist für die optionale Betreiberkonfiguration `LUKAS_REVIEWED_ROUTES` vorgesehen. Intern geprüfte Messungen verwenden. Keine Kundeneingaben oder Nutzernamen übernehmen. Ohne diese Liste gilt die bisherige Auswahl. Eine geänderte Liste benötigt keine neue öffentliche Schnittstelle.

Ein Kandidat muss bereits als Alternative zur Verfügung stehen. Nur derselbe Anbieter, dieselbe Modellklasse, Aufgabe und dasselbe Profil sind zugelassen. Mindestens 30 verschiedene reale Einzelfälle, keine verlorene Anforderung, kein schlechterer Bewertungswert, alle Kandidatenfälle gelöst, mindestens 5 % geringere Kosten je Lösung und geringere Gesamtkosten. Die älteste Messung darf höchstens 30 Tage zurückliegen. Diese konservativen Startwerte sind keine Qualitätsgarantie. Bei veralteten oder fehlenden Daten gilt die normale Reihenfolge. Eine leere Konfiguration nimmt die Umordnung zurück.

## Verbrauch und Verteilung

Die Betreiberübersicht liefert `ledger` für den UTC-Monat. `backgroundSubsetMicros` ist eine Teilmenge. Videoauswertung und Rechnerzähler fließen über vorhandene Buchungen ein. Für weitere Anbieterpositionen verarbeitet `reconcileMeter` eindeutige Belegreferenzen und ganzzahlige Verbrauchseinheiten mit einem Preis in Mikro-USD pro Block. Für bereits erfasste Leistungen die vorhandene Buchung nach ID berichtigen. Für zusätzliche Leistungen nur bisher ungebuchte Beträge mit Leistungsdatum erfassen. Keine zweite Buchung für dieselbe Rechnung. Ohne Anbindung der jeweiligen Verbrauchsquelle ist `noEntries` eine Liste fehlender Einträge und kein Nachweis kostenloser Nutzung. Die Funktion lädt keine Rechnungen herunter.

Der zusätzliche Spielraum setzt eine aktive gemeinsame Budgetverwaltung voraus. Nur qualifizierte Mitglieder mit mindestens verbrauchtem Basisanteil können ab der zweiten Hälfte ihrer Periode aus dem freien, zeitanteilig verfügbaren Überschuss mehr bekommen. Bei Abgängen, Risiko oder Schulden bleibt dieser Zusatz gesperrt. Reservierungen laufen weiter durch die bestehende globale Sperre und die Tarifgrenzen. Die normale 10-%-Reserve und der Schutz von 75 % des regulären Anteils bleiben erhalten.

## Vorbereitete Tests

Mit einer Node-Version mit TypeScript-Unterstützung sind `node --experimental-strip-types --test scripts/turn-efficiency.test.mjs` und `node scripts/mutate-turn-efficiency.mjs` für spätere lokale Läufe vorgesehen. Die Mutationstests kopieren nur die benötigten Module in ein temporäres Verzeichnis. Sie ändern weder Repository noch Produktionsdaten. Die Offline-Suite ersetzt keine produktive Qualitätsmessung oder Prüfung paralleler Datenbanktransaktionen.
