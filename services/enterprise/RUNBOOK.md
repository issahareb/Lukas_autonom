# L.U.K.A.S. Enterprise · Betriebshilfe

Die Anwendung besteht aus dem Webdienst, dem im selben Prozess laufenden Worker und PostgreSQL. Die Warteschlange bleibt in der Datenbank. Die Anzeige unter Cockpit → System & Wartung setzt eine erreichbare Anwendung voraus. Bei Ausfall des gesamten Macs von einem zweiten Gerät prüfen. Ein HTTP-Erfolg auf /health belegt nur, dass Webdienst und Datenbank antworten. Ohne externen Prüfbericht keine Aussage über den Mac oder Drittdienste treffen.

## Verbindungen
Teams setzt einen einzelnen Entra-Mandanten, persönlichen Chat mit dem Bot, zugeordnete Entra-ID und einen verschlüsselten Rückkanal voraus. Im persönlichen Chat eine Testfrage stellen und den Eingang, die Auftragsausführung sowie die empfangene Antwort getrennt prüfen. Gruppen und Kanäle sind nicht angebunden. Für Slack zuerst /lukas help, dann /lukas knowledge mit Testfrage verwenden. Den Workspace und die Zuordnung zum persönlichen Konto prüfen. Bei unklarem Versandstatus vor Wiederholung den Eingang kontrollieren.

Ein IMAP-Test prüft ausschließlich das eigene Postfach. Mitarbeiter benötigen eine persönliche Zuordnung. Der Test sendet keine Nachricht. Verbindungsfehler können vom Anbieter, abgelaufenen Zugangsdaten oder Berechtigungen stammen. Keine Kennwörter, Schlüssel oder Nachrichten in den Chat kopieren.

## Modelle und Agenten
Im Chat eine vorhandene Rolle wählen, dann im Cockpit Agent konfigurieren öffnen. Prüfen, ob ein Modell freigegeben ist. Neue Modelle müssen zuerst im Betrieb in ENTERPRISE_ALLOWED_MODELS eingetragen und getestet werden. Änderungen an Profilen setzen die Kontexte der zugewiesenen Personen zurück und stoppen deren offene Aufträge. Ein Profil-Rollback stellt diese Inhalte nicht wieder her. Für SKILL.md werden eigenständige Textanweisungen mit name und description im YAML-Kopf akzeptiert. Keine Skripte oder zusätzlichen Rechte.

## Betrieb und Kosten
Bei erhöhtem Verbrauch die 24-Stunden-Fenster je Agent und Modell vergleichen. Gruppen erzeugen mehrere Aufträge. Delegationen und zusätzliche Werkzeugrunden können mehrere Modellaufrufe erzeugen. Das Monatslimit gilt je ausführendem Agenten ab UTC-Monatsanfang. Es wird vor dem nächsten Aufruf geprüft. Preisgrenzen separat beim Anbieter konfigurieren. Pausieren verhindert neue Modellaufrufe und den Start wartender Aufträge. Laufende externe Aktionen können enden. Bei unklarem Zustand zuerst den Ausführungsbeleg prüfen.

## Datensicherung
Die Anzeige trennt Zeitpunkt der Datenbankkopie, Integritätsprüfung und Wiederherstellungsprobe. Ohne Eintrag ist der Stand unbekannt. Die Probe erstellt nur eine neue Prüfdatenbank. Sie verändert die Betriebsdatenbank nicht. Browserdaten und Schlüssel separat sichern. Vor Updates Wiederherstellung testen. Bei Störungen keine Datenbank überschreiben. Fernwartung nur nach Freigabe.
