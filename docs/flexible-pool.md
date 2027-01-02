# Flexible Zuteilung bei gemischter Nutzung

Das Ziel von 8 € betrifft den Durchschnitt der qualifizierten, zahlenden Produktionskonten. Bei 10 % Puffer stehen regulär 7,20 € je Konto zur Verfügung. Zulassungen laufen weiterhin unter der gemeinsamen Reservierungssperre. Offene Reservierungen und geschätzte Beträge belegen bereits Geld.

## Verteilung

- Der anfängliche Schutz liegt bei 5,40 €. Für jede andere bezahlte Dienstperiode wird der verstrichene Anteil p getrennt ermittelt. Hat das Konto bereits Kosten u einschließlich Reservierungen, werden höchstens min(2,70 € × p, max(0, 5,40 € × p − u)) zur gemeinsamen Nutzung freigegeben. Die Berechnung erfolgt in Mikro-Dollar zum Poolkurs mit Abrundung. Aktuell wartende Konten geben nichts zusätzlich frei.
- Es verbleiben mindestens 2,70 € Schutz einschließlich Eigenverbrauch. Ein bislang wenig genutztes Konto kann bei späterer intensiver Nutzung um freie Mittel konkurrieren. Bereits verbrauchte Beträge können nicht zurückgeholt werden. Damit entfällt die bisherige durchgängige Absicherung von 5,40 €.
- Die neue Zuteilung ist auf 7,20 € plus 28,80 € × p begrenzt. Die bestehende Verteilung bleibt als Untergrenze der Logik erhalten. Neue Freigaben erfordern mindestens zwei finanzierende Konten, eine bezahlte Mitgliedschaft und einen Pool ohne offene Risiken, Schulden oder bekannte Abgänge. Es gibt keinen garantierten Anspruch auf 36 €.
- Der monatliche Spielraum bei Pro und Max wächst mit der Zuteilung. Suchanzahl, Hintergrundlimits, Notreserve, Modellwahl und Freigaben bleiben unverändert. Jeder Kauf von Rechenleistung muss weiter in den aktuell verfügbaren Betrag passen. Die zusätzliche Freigabe ist kein Guthaben und wird bei jeder Reservierung neu bestimmt.
- Bei knappen Mitteln prüft die Datenbank die aktiven Dienstperioden statt der gesamten Buchungshistorie. Die zusätzliche Abfrage unter der Sperre kann bei großen Pools die Latenz erhöhen. Lastmessungen stehen aus.

## Rechenbeispiel am Periodenende

600 × 2 € + 300 × 6 € + 100 × 33,11 € ergeben 6.311 € von 7.200 € regulärem Budget. Zuzüglich 600 × 0,70 € verbleibendem Schutz sind 6.731 € gebunden. 469 € bleiben frei. Das ist eine Grenzbetrachtung bei synchronen Perioden, ohne weitere Kosten, konkurrierende Reservierungen, Risiken oder Abgänge. Unterschiede im Nutzungsverlauf können das Ergebnis ändern.

Für die Offline-Projektion kann `mix.cohorts` die übrigen zahlenden Nutzer getrennt als `[{"count":600,"eur":2},{"count":300,"eur":6}]` angeben. Die 100 Vergleichskonten stehen separat in `similar`. Die Hochrechnung setzt einen vollständigen Nutzungstag voraus und prüft keine konkreten Reservierungszeitpunkte oder Tarifgrenzen.

Vorbereitete Fälle in `services/cloud/pool-scenarios.mjs` und `services/cloud/flexible-pool.test.mjs` umfassen 31 Tage, verschiedene Poolgrößen, konkurrierende Anfragen, Erstattungen und Risikosperren. Keine Messung realer Einsparungen.

## Modal als getrenntes Rechenguthaben

Für geeignete Aufgaben kann der Cloud-Dienst das [Modal-Gratisguthaben](../services/modal/README.md) verwenden. Der Betreiber sieht im Feld `pool.modal` der Kostenübersicht das lokale Monatslimit, die reservierten Beträge, den verbleibenden Spielraum und die Aufteilung nach Aufgaben. Das Limit erneuert sich automatisch am ersten Tag jedes Monats um 00:00 UTC. Es gibt keinen Übertrag und keine monatliche Bestätigung. Modal kann zum Beispiel durch Imagebau bereits weniger Gratisguthaben zur Verfügung stellen. Alle Beträge stehen in Mikro-US-Dollar. Das Feld fehlt, wenn weder eine Konfiguration noch ein aktueller Zeitraum existiert.

Die Obergrenze von 30 USD gilt gemeinsam für alle Konten und Aufgaben. Die Reservierungen stehen außerhalb der kostenpflichtigen Buchungen. Der Abo-Pool erhält dadurch weder einen pauschalen Zuschlag noch eine Gutschrift auf bereits verbuchte Ausgaben. Der Zielwert von 8 € pro zahlendem Kunden, der Puffer von 10 % und das separate Budget für Railway-Rechner bleiben unverändert. Nur tatsächlich entfallene kostenpflichtige Aufrufe können die Ausgaben senken. Die Ansicht zeigt keine hochgerechneten Einsparungen.
