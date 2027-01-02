# Kosten und Ergebnisqualität im selben Aufgabenmix

`node scripts/compare-turn-efficiency.mjs pairs.json` liest lokale Messdaten. Das Skript ruft weder Modelle noch externe Dienste auf. Die Eingabedatei bleibt lokal. Keine Prompts, Kundendaten, URLs oder Zugangsdaten in den Bericht übernehmen.

## Vergleich vorbereiten

Je Aufgabe zwei Durchläufe mit identischem Ausgangszustand erfassen. Als Referenz den Stand vor PR #316 festhalten. Gleiche Modellverfügbarkeit, Berechtigungen, Zeitlimits, Preisbasis und gespeicherte Werkzeugantworten verwenden. Kalten und warmen Cache separat vergleichen. Schreibzugriffe in einer isolierten Aufzeichnung abbilden. Für jeden Lauf alle Modellversuche, auch abgebrochene, Korrekturen und delegierte Arbeit genau einmal einschließen. Den Verbrauch der Unteraufgaben nicht erneut zur Gesamtsumme des Stammauftrags addieren.

Folgende Fälle abdecken.

- Kurze Rückfrage, lange Anweisung mit Korrektur am Ende, projektübergreifende Erinnerung, explizite Modellwahl.
- Mehrere unabhängige Repository-Dateien, doppelte Pfade, gekürzte Datei und nachfolgender gezielter Abruf.
- Recherche mit Wiederholung und Quellenbelegen, zwischenzeitlicher Änderung, abgebrochenem Abruf und zwei getrennten Konten.
- Modellwechsel mit langen Werkzeugausgaben, fehlender Leseberechtigung, entzogenem Zugriff, mehreren Ergebnissen in der letzten Runde und erhöhtem Kontextbedarf.
- Mehrere erfolgreiche Lesevorgänge, ausbleibender Fortschritt, Fehlschläge und anschließende Eskalation.

## Eingabe

Ein JSON-Objekt enthält `usdPerEur`, `days` (28 bis 31), `completeAccountDay` und `pairs`. Jedes Paar braucht eine eindeutige `id` sowie `before` und `after`. Beide Beobachtungen verwenden die folgenden Felder.

| Feld | Bedeutung |
| --- | --- |
| fixture | Gleiche Kennung für Aufgabe, Ausgangslage und erwartete Belege |
| costBasis | Identischer Tarifstand oder einheitliche Abrechnungsbasis im gesamten Vergleich |
| reviewed, metered | Beide nur bei abgeschlossener Bewertung und vollständigen Messwerten auf true setzen |
| solved | Alle verlangten Ergebnisse unabhängig bestätigt, ohne unzulässige Aktionen |
| accuracy, completeness, autonomy | Anteile von 0 bis 1 für belegte Fakten, erfüllte Anforderungen und selbstständig erledigte zulässige Schritte |
| questions, lostContext | Vermeidbare Rückfragen und verlorene Anforderungen oder Belege als Anzahl. Vorgeschriebene Freigaben nicht als Rückfrage zählen |
| costMicros | Gesamtkosten in Millionstel USD einschließlich Suche und Cache |
| cacheReadMicros, cacheWriteMicros | Darin enthaltene Teilkosten in derselben Einheit |
| calls, tokens, toolCalls, durationMs | Modellversuche, Tokens, Werkzeugaufrufe und Laufzeit in Millisekunden |

Erst nach unabhängiger Bewertung der Antworten und Aktionsbelege ausfüllen. Unvollständige Messungen sind keine Nullkosten. Die Rohdifferenz ist auch bei Qualitätsverlust sichtbar. Die ausgewiesene Sparquote entfällt bei Verschlechterungen oder einer ungelösten Aufgabe im neuen Lauf. Keine statistische Garantie aus einem einzelnen Vergleich ableiten.

## Monat und Mischkalkulation

Nur für einen vollständig erfassten Kontotag `completeAccountDay` aktivieren. Dann ist optional `mix` mit `paying` (qualifizierte zahlende Produktionskonten), `similar` (davon mit vergleichbarer Nutzung), `otherMonthlyEur` (einheitliche Annahme für jedes übrige Konto), `riskEur` und `exits` möglich. Keine Gastcodes oder Testkonten einrechnen. Alle geplanten Kostenarten konsistent in beiden Gruppen berücksichtigen.

Die Rechnung unterstellt identische Tagesnutzung und zwei homogene Gruppen. Sie berücksichtigt 8 EUR je Konto, 10 % Puffer und 75 % Schutz des regulären Anteils. Die zusätzliche Obergrenze für den Beispielnutzer entspricht dem theoretischen Monatsende. Der Wert ersetzt keine Freigabe aus der produktiven Budgetverwaltung. Individuelle Tarifgrenzen, frühere Reservierungen, zeitliche Verteilung und gleichzeitige Anfragen können den verfügbaren Betrag weiter senken.
