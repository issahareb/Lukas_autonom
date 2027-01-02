# Kosten pro abgeschlossener Aufgabe

Ein Tageswert von 1,78 USD bis 19:54 Uhr ist eine Momentaufnahme. Bei einem angenommenen Kurs von einem Dollar je Euro und 31 gleichen Tagen kostet dieses Profil 55,18 €. Für 10–12 € wären rund 0,32–0,39 € pro Tag oder 78,3–81,9 % weniger nötig. Diese Werte dienen der Auswertung. Sie verändern weder Berechtigungen noch die erlaubten Arbeitsrunden oder Modelle.

## Verhalten nach Integration

- Bei langen Ergebnissen aus Seiten, Dateien und GitHub ergänzt die bestehende Verdichtung bis zu zwei wörtliche Ausschnitte zu markanten Bezeichnern der Frage. Vorhandene Belege, Kopf, Ende und der Zugriff auf das Original bleiben erhalten. Die Auszüge sind unzuverlässige Quelldaten wie das übrige Werkzeugergebnis. Sie können zusätzliche Eingabetokens kosten.
- `lies_ergebnis` akzeptiert neben der gewohnten Bereichsabfrage optional `suchbegriffe` mit bis zu acht wörtlichen Begriffen. Trefferzahlen ab dem gewünschten Offset und bis zu acht Fundstellen kommen in einer Antwort. Alle Positionen beziehen sich auf das ursprüngliche Ergebnis in UTF-16. Eine Suche mit mehreren Begriffen kann mehrere Modellrunden ersetzen. Fehlende, abgelaufene oder entzogene Referenzen liefern keinen Text.
- `mcp_find_tool` kann über `exactTools` bis zu acht bekannte vollständige MCP-Namen in einem autorisierten Katalog nachschlagen. Mehrdeutige Treffer werden ausgelassen. Zu große Antworten müssen aufgeteilt werden. Die Option benötigt die kompakte Suche außerhalb des isolierten Workspace. Jede Ausführung durchläuft weiterhin die reguläre Freigabe und Validierung.

## Optionale Wiederverwendung auf dem API-Server

Für den persistenten Index ein privates Verzeichnis auf einem dauerhaften Volume mit Modus 0700 und Eigentümer des Dienstprozesses über `LUKAS_EVIDENCE_DIR` konfigurieren. Einen unabhängigen zufälligen 32-Byte-Schlüssel als 64 Hexzeichen ausschließlich serverseitig in `LUKAS_EVIDENCE_KEY_HEX` setzen. Keine Schlüssel ins Repository. Ohne beides erfolgt die Berechnung im Speicher.

Der Index speichert verschlüsselte Trefferzahlen und Bereiche für identische Suchanfragen auf identischen Originalen je Gespräch. Er ersetzt keine Quellenabfrage und speichert keine Antworten, Freigaben oder Dokumentinhalte. Spätestens nach 24 Stunden werden die Ergebnisse neu berechnet. Bis zu 512 Slots bleiben bis zum Überschreiben oder Löschen im Verzeichnis. Bei Schlüsselwechsel, geänderten Daten oder Fehlern wird neu berechnet. Eine aktuelle Referenz ist immer erforderlich. Das spart lokale Verarbeitung und ermöglicht gezieltes Nachlesen. Eine direkte Ersparnis von Modellkosten entsteht nur bei weniger übertragenen Daten oder eingesparten Modellrunden.

## Zusätzliche lokale Textaufgaben

Nur bereits verbundene, verfügbare und durch die Routenrichtlinie zugelassene eigene Server kommen infrage. Die bestehende Auswahl für kleine Aufgaben bleibt bestehen. Für die zusätzliche Stufe muss `LUKAS_ROUTINE_REVIEWS` die freigegebene Liste aus `routingEvidence` enthalten. Ohne Bericht bleibt die bisherige Modellauswahl erhalten. Es wird kein Server bereitgestellt.

1. Im [Vergleich](reviewed-efficiency.md) für die lokale Seite `endpointSha256` als SHA-256 der exakten registrierten Basisadresse in Hex, `includesHosting: true` und gegebenenfalls noch nicht eingerechnete Betriebskosten als `additionalHostingMicros` in Mikro-USD je Aufgabe angeben. Kosten nur einmal berücksichtigen. Keine fehlenden Messwerte durch Nullen ersetzen.
2. Erforderlich sind mindestens 30 verschiedene reale, unabhängig bewertete Fälle je Paar, kein Qualitäts-, Vollständigkeits- oder Autonomieverlust, keine Berechtigungsverletzung, alle Aufgaben lokal gelöst, mindestens 5 % weniger Gesamtkosten und maximal 30 Tage alte Daten. Nach Modell- oder Serveränderungen den Bericht verwerfen.
3. Nur die erste Runde automatisch gewählter allgemeiner Textaufgaben im Chat kommt infrage. Feste Vorgaben, Medien, Toolfortsetzungen, komplexe Aufgaben und budgetpflichtige Hintergrundarbeit bleiben außerhalb dieser Stufe. Bei zu engem Kontext, technischen Problemen, fehlenden Platzhaltern, unvollständiger Ausgabe oder einem Werkzeugwunsch übernimmt das ursprüngliche Modell vor einer Ausführung. Das ersetzt keine fachliche Prüfung der Antworten.

## Monatsvergleich

Für eine vollständige Tagesmessung im Offline-Vergleich `completeAccountDay` nur bei lückenloser Abdeckung setzen. `additionalHostingEurPerMonth` enthält den verbleibenden monatlichen Hostinganteil. Explizit 0 verwenden, wenn bereits alle Betriebskosten enthalten sind. Ohne diese Angabe bleibt `usageTarget` offen. Die bestehende Mischkalkulation berücksichtigt den zusätzlichen Betrag für das betrachtete Profil. Für die übrigen Gruppen Vollkosten angeben. Die Verteilung verschiebt verfügbares Budget und senkt für sich genommen keine Rechnung.

Vorbereitete synthetische Fälle stehen in `scripts/routine-efficiency.test.mjs` und `artifacts/api-server/src/lib/result-lookup.test.ts`. Es liegen keine neuen Messergebnisse vor.
