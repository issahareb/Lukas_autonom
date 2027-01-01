# Weniger Cache-Schreibkosten

Der Zielwert von 0,35 € pro vollständigem Nutzungstag ist ausschließlich ein Messwert. Es gibt keine zusätzliche Budgetgrenze. Modelle, Denkaufwand, Werkzeuge, Freigaben, Abrufrechte und Rundenzahlen bleiben von der Schreibsteuerung unabhängig.

## Stabiler Verlauf

- Beim ersten erfolgreichen Werkzeugdurchlauf mit einem Modell merkt sich Lukas pro Modell und Server die bereits für die Übergabe geeigneten Leseergebnisse. Er speichert dafür lediglich Aufruf-IDs im laufenden Auftrag. Bei einer Rückkehr zu diesem Modell wächst die Menge nicht nachträglich. Die normale gebündelte Verdichtung bleibt aktiv.
- Beim Überschreiten der Bündelgrenze behalten übergebene Ergebnisse ihre Darstellung. Die Berechnung der voraussichtlichen Kontextgröße belegt keine Speicherplätze für Originale. Für jede tatsächliche Übergabe gelten die aktuellen Berechtigungen, die gewünschte Kontexttiefe, der verfügbare Ergebnisleser und die Kapazität des Speichers.
- Bei langen OpenAI-Verläufen bleiben neue Systemhinweise an ihrer Stelle im erhaltenen Verlauf. Frühere Anweisungen bleiben erhalten. Die Auswahl der abgeschnittenen Dialoge folgt der bisherigen Fensterlogik.
- Die Reihenfolge bereits bekannter Werkzeuge bleibt innerhalb eines Auftrags stabil. Es werden nur aktuell freigegebene Definitionen mit dem aktuellen Schema übertragen. Identische lange Werkzeugausgaben erhalten im Responses-Adapter nur innerhalb derselben Frage einen Rückverweis. Jede Aktion behält ihre eigene ID.

## Schreibstrategie

Die Entscheidung basiert auf den vorhandenen Belegen eines Auftrags und den Raten des Modellkatalogs. Ein vermiedener Schreibvorgang verursacht bei normaler Übertragung weiterhin Eingabekosten. Der vermeidbare Aufpreis ist die Differenz zwischen Schreibpreis und normalem Eingabepreis. Einsparungen durch günstigere Lesezugriffe werden gegengerechnet.

Für unterstützte OpenAI-Werkzeugrunden beginnt Lukas mit der automatischen Speicherung. Nach zwei wiederholten teuren Fehlversuchen ab 2.000 Eingabetokens, weniger als 20 % Leseanteil und mehr als 50 % Schreibanteil pausiert er das automatische Speichern des Endes für zwei reguläre Anfragen. Voraussetzung ist, dass der Lesevorteil den Schreibaufschlag nicht deckt. Die stabilen Markierungen bleiben zunächst erhalten. Bei erneutem Misserfolg verlängert sich die Pause bis auf acht Aufrufe. Bei anhaltend vollständig fehlender Wiederverwendung entfallen während dieser verlängerten Pause auch die übrigen Markierungen. Danach folgt auf der nächsten regulären Anfrage wieder der automatische Modus.

Es gibt keine zusätzlichen Probeaufrufe. Ein neues Gespräch, andere Zugangsdaten oder ein anderes Modell erhalten einen eigenen Zustand innerhalb des Auftrags. Fehlende Messwerte, unbekannte Preise oder rentable Wiederverwendung beenden die Pause. Sprachfragmente, Websuche, Abschlussantworten ohne aktive Werkzeuge und ältere Modelle behalten ihre bisherigen Regeln. Der Anbieter entscheidet, welche Eingaben tatsächlich gespeichert und berechnet werden.

## Offline-Auswertung

Den [Vergleich bewerteter Aufträge](reviewed-efficiency.md) um die folgenden Angaben ergänzen.

- `completeAccountDay` nur bei vollständiger, vergleichbarer Tagesabdeckung einschließlich Fehlversuchen, Unteraufträgen und Ausweichmodellen setzen.
- `additionalDailyMicros` erfasst im Kandidaten fehlende Tagesgebühren in Mikro-USD, etwa 80000 für acht Cent Suchgebühren. Bereits enthaltene Gebühren mit 0 ansetzen.
- `additionalHostingEurPerMonth` enthält den verbleibenden monatlichen Hostinganteil in Euro. Bereits umgelegte Beträge nicht erneut zählen.
- `writes.writeDeltaMicros` zeigt die Änderung der Schreibkosten. `writes.otherDeltaMicros` umfasst die übrigen Kosten innerhalb der Vergleichspaare. Ihre Summe ist die Differenz der gepaarten Gesamtkosten. Externe Zuschläge gehen nur in die absolute Ziel- und Monatsrechnung ein.
- `writes.day` bleibt ohne vollständige Kostenangaben offen. `atTarget` setzt beidseitig gelöste, gemessene, unabhängig geprüfte reale Aufgaben ohne Regelverstöße und ohne Rückschritt bei Qualität, Vollständigkeit, Autonomie, Kontextverlust oder Rückfragen voraus.

Die vorbereiteten Tests in `scripts/cache-write-policy.test.mjs`, `artifacts/api-server/scripts/check-cache-boundaries.mjs` und `artifacts/api-server/src/lib/turn-handoff.test.ts` verwenden synthetische Eingaben. Sie liefern keine Prognose der tatsächlichen Kosten.
