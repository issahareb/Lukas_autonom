# Manueller Vergleich des Abo-Verbrauchs

Die Vergleichsansicht ist ausschließlich für Debug-Konfigurationen mit der zusätzlichen Bedingung `LUKAS_PLAN_COMPARISON` vorgesehen. Die Projektvorgaben bleiben unverändert. Es gibt keine automatische Anmeldung, keinen automatischen Versand und keine zusätzliche Abrechnungsroute.

## Ablauf

1. Im bestehenden Abo-Chat einen leeren Verlauf ohne Anhänge verwenden. Die Vergleichsansicht bietet fünf synthetische Aufgaben mit Bewertungskriterien. Sie kann eine Aufgabe in ein leeres Eingabefeld übernehmen.
2. Dieselbe Aufgabe in beiden Apps von Hand senden. Bei der Reihenfolge der Apps abwechseln. Modell, Denkaufwand, Workspace und Ausgangssituation abgleichen.
3. Den Stand desselben Wochenkontingents jeweils unmittelbar vorher und nach Aktualisierung der Anzeige notieren. Resets, Parallelverbrauch, Credits und abweichende Modelle ausschließen. Instant getrennt betrachten.
4. Eine Aufgabe nur bei Erfüllung aller Kriterien als gelöst markieren. Der Vergleich summiert die verbrauchten Prozentpunkte aller einbezogenen Versuche einschließlich Fehlschlägen und teilt sie pro App durch die Zahl der gelösten Aufgaben. Gerundete Werte erlauben keine exakte Kostenaussage.

Die App erfasst nur direkte iPhone-Aufträge mit exakt einem der vorgegebenen Texte und ohne Anhänge. Fehlende Tokenangaben bleiben offen. Die Messreihe gehört zur verbundenen Sitzung und wird beim Trennen verworfen. Der manuelle Export verwendet die lokale Zwischenablage für zwei Minuten. Keine privaten Informationen in die Bewertungsfelder eintragen.

## Synthetische Fälle

Die Swift-Dateien in diesem Skriptordner bilden zusammen ein separates Offline-Beispiel für die ursprünglichen Protokollfälle. Es nutzt erfundene Anmeldedaten, erzeugt Schlüssel nur flüchtig, konstruiert Anfragen ohne Versand und prüft simulierte Ereignisse. Es gehört keinem App-Target an. Diese Fälle liefern keinen Nachweis für eine Live-Anmeldung oder den aktuellen Produktionsclient.
