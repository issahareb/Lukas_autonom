# Enterprise-Demo betreiben

Im Cockpit zeigt der Systemassistent die eigenen Messwerte der letzten 24 Stunden. Er kann weder Befehle ausführen noch auf die Inhalte der Chats oder Dokumente zugreifen. Er sieht die eigene Frage, die Namen der konfigurierten Modelle, die letzte Revision, Verbindungszustände und aggregierte Verbrauchsdaten. Die Diagnose zählt als Auftrag. Die Statusanzeige belegt keine erfolgreiche externe Anmeldung.

Im Workflow-Builder zwei bis vier Agenten hinzufügen, sortieren und den Ablauf speichern. Jeder Durchlauf hat einen eigenen Gesprächskontext. Die Agenten lesen nur freigegebene Quellen. Pro Schritt fällt ein Auftrag an. Eine gespeicherte Reihenfolge ist keine Freigabe. Die Rechte werden bei jedem Durchlauf erneut geprüft. Bei Abbruch können bereits abgeschlossene Schritte abgerechnet sein.

## Freigabe und Rückkehr

Bei einem Railway-Deployment prüft der neue Container vor der Umschaltung den Datenbankzugriff und bearbeitet eine synthetische Testakte in einem eigenen, temporären Datenbankschema. Der isolierte Prüfprozess erhält einen Testschlüssel. Er beantwortet Modellanfragen lokal und verwirft unerwartete Netzwerkziele. Die Protokolle enthalten `Enterprise offline workflow PASS` und `Enterprise offline diagnosis PASS`. Die Tabelle `enterprise_releases` kennzeichnet diese Prüfungen mit `offline-v1:`. Sie bestätigen die interne Verarbeitung. Die Erreichbarkeit und Qualität der echten Modelle bleiben ungeprüft.

Bei einem Fehler bleibt der öffentliche Listener geschlossen. Die bestehende Version bis zum erfolgreichen Healthcheck weiterbetreiben. Automatische Neustarts führen keine kostenpflichtigen Modelltests aus. Reguläre Benutzeraufträge und die bewusste Freigabe neuer Modelle im Cockpit können weiterhin Modellkosten verursachen. Die tägliche Abfrage der Modellkataloge ruft nur Metadaten ab. [Manuelle Prüfungen](README.md#betrieb-und-prüfung)

Zum Neustart im Cockpit als Geschäftsführung die Runtime auswählen und innerhalb einer Minute bestätigen. Der Supervisor startet den Anwendungsprozess neu. Datenbank und Hosting bleiben in Betrieb.

Bei einem Fehler nach der Umschaltung im Railway-Dienst der Demo das letzte erfolgreiche Deployment auswählen und nach Freigabe erneut bereitstellen. Anschließend /health und die Anmeldeoberfläche prüfen. Die Änderungen an der Datenbank sind additiv. Bei einem reinen Code-Rollback weder Volumes zurücksetzen noch Einladungen neu anlegen. Ein vollständiger Daten-Rollback erfordert eine verifizierte Sicherung und eine gesonderte Freigabe. Zuerst auf einem separaten Volume wiederherstellen und prüfen. Neuere Änderungen können verloren gehen.

## Teams einrichten

Einen Azure Bot für genau einen Tenant mit der Route /api/teams/messages registrieren. ENTERPRISE_ENTRA_TENANT, ENTERPRISE_BOT_CLIENT und ENTERPRISE_BOT_SECRET im Hosting hinterlegen. ENTERPRISE_TEAMS_USERS enthält eine JSON-Zuordnung von Entra-Objekt-ID zu lokaler Benutzer-ID. Ausschließlich freigegebene Konten zuordnen. Der persönliche Chat akzeptiert die Agenten-ID gefolgt von der Frage, etwa „analyst Welche Prioritäten ergeben sich?“. Der Bot aktiviert keine Einladungen. Nicht verknüpfte, gesperrte und abgelaufene Konten erhalten keinen Zugriff. Für die Abnahme sind ein realer Tenant, ein Slack-Workspace und ein freigegebenes Postfach erforderlich.

## Modellwechsel und Prüfung

Die Demo startet mit den enthaltenen Modellen. Unter Plugins → KI-Anbieter & Modelle kann jedes Konto optional eigene Schlüssel für OpenAI, Anthropic oder Google hinterlegen. Die Verschlüsselung ist an Konto und Anbieter gebunden. Die Geschäftsführung prüft neue Modellkennungen, sieht keine Schlüssel und kann die drei Stufen der Automatik getrennt ändern. Eine Anbieterfreigabe gilt für die aktuell verbundenen Konten mit diesem Modell. Der Dienst fragt die Kataloge bei Fälligkeit täglich ab, sofern der Anbieter den Abruf erlaubt. Er vergleicht keine Preise. Vor einem Wechsel aktuelle Preise, Datenfreigaben und Eignung für Werkzeuge prüfen.

Bei getrenntem Anbieter werden betroffene Agenten auf Automatik gesetzt. Den Schlüssel zusätzlich beim Anbieter widerrufen. Eigene Schlüssel werden beim nächsten stündlichen Durchlauf nach Ablauf des Zugangs entfernt. Für die eigenen Agenten gilt die Auswahl auch in Gruppenchats und verbundenen Kanälen. Verlauf und freigegebene Quellen können zum gewählten Anbieter gelangen.

Gespeicherte Workflows verwenden eine PostgreSQL-Warteschlange mit einem Checkpoint je Ergebnis. Je Schritt wird ein Auftrag verbraucht, die unabhängige Prüfung durch ein enthaltenes OpenAI-Modell verbraucht einen weiteren. Ein unklarer laufender Schritt wird nach fünf Minuten gestoppt. Vor erneutem Start den Verlauf prüfen. Ergebnisse sind bis zu 24 Stunden abrufbar und werden bei geänderten Zugriffsrechten gesperrt. Die Lernstatistik enthält feste Prüfschritte, keine Antworttexte.
