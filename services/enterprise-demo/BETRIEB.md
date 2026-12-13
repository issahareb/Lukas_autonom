# Enterprise-Demo betreiben

Im Cockpit zeigt der Systemassistent die eigenen Messwerte der letzten 24 Stunden. Er kann weder Befehle ausführen noch auf die Inhalte der Chats oder Dokumente zugreifen. Er sieht die eigene Frage, die Namen der konfigurierten Modelle, die letzte Revision, Verbindungszustände und aggregierte Verbrauchsdaten. Die Diagnose zählt als Auftrag. Die Statusanzeige belegt keine erfolgreiche externe Anmeldung.

Im Workflow-Builder zwei bis vier Agenten hinzufügen, sortieren und den Ablauf speichern. Jeder Durchlauf hat einen eigenen Gesprächskontext. Die Agenten lesen nur freigegebene Quellen. Pro Schritt fällt ein Auftrag an. Eine gespeicherte Reihenfolge ist keine Freigabe. Die Rechte werden bei jedem Durchlauf erneut geprüft. Bei Abbruch können bereits abgeschlossene Schritte abgerechnet sein.

## Freigabe und Rückkehr

Der Push auf enterprise-demo startet den Build. Vor der Umschaltung bearbeitet eine lokale Kopie im neuen Container eine getrennte Testakte mit Luna und Terra. Sol prüft den Datenbankstatus. Das temporäre Datenbankschema wird anschließend entfernt. Bei Fehlern bleibt der neue Container ohne öffentlichen Listener. Die bestehende Version bis zum erfolgreichen Healthcheck weiterbetreiben. Diagnoselogs auf Enterprise workflow PASS und Enterprise diagnosis PASS prüfen. Die Tests verursachen Modellkosten pro Deployment.

Zum Neustart im Cockpit als Geschäftsführung die Runtime auswählen und innerhalb einer Minute bestätigen. Der Supervisor startet den Anwendungsprozess neu. Datenbank und Hosting bleiben in Betrieb.

Bei einem Fehler nach der Umschaltung im Railway-Dienst der Demo das letzte erfolgreiche Deployment auswählen und nach Freigabe erneut bereitstellen. Anschließend /health und die Anmeldeoberfläche prüfen. Die Änderungen an der Datenbank sind additiv. Bei einem reinen Code-Rollback weder Volumes zurücksetzen noch Einladungen neu anlegen. Ein vollständiger Daten-Rollback erfordert eine verifizierte Sicherung und eine gesonderte Freigabe. Zuerst auf einem separaten Volume wiederherstellen und prüfen. Neuere Änderungen können verloren gehen.

## Teams einrichten

Einen Azure Bot für genau einen Tenant mit der Route /api/teams/messages registrieren. ENTERPRISE_ENTRA_TENANT, ENTERPRISE_BOT_CLIENT und ENTERPRISE_BOT_SECRET im Hosting hinterlegen. ENTERPRISE_TEAMS_USERS enthält eine JSON-Zuordnung von Entra-Objekt-ID zu lokaler Benutzer-ID. Ausschließlich freigegebene Konten zuordnen. Der persönliche Chat akzeptiert die Agenten-ID gefolgt von der Frage, etwa „analyst Welche Prioritäten ergeben sich?“. Der Bot aktiviert keine Einladungen. Nicht verknüpfte, gesperrte und abgelaufene Konten erhalten keinen Zugriff. Für die Abnahme sind ein realer Tenant, ein Slack-Workspace und ein freigegebenes Postfach erforderlich.
