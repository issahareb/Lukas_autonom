# Persönlicher Chatserver und Cloud-Rechner

In der iPhone-App unter **Werkzeuge → Arbeitsplatz → Arbeitsumgebungen** ein Cloud-Konto verbinden. Den gewünschten Rechner auswählen und **Lukas darf diesen Rechner steuern** einschalten. Das Zielkonto steht während der Freigabe am Eingabefeld. Nachrichten, Wissen und das Modellrouting bleiben beim persönlichen Server. Mit der Freigabe können Dateiinhalte und Ausgaben den Server und seine KI-Anbieter erreichen. Nur für einen vertrauenswürdigen Server aktivieren.

## Geltungsbereich

- Für alle angemeldeten Konten mit freigeschaltetem Rechner, IDE, gültiger Sitzung und erforderlicher KI-Zustimmung. Es gibt keine Betreiberliste für diese Funktion. Die Cloud prüft Tarif, Budget und Not-Stopp. Für die Sitzung des persönlichen Servers sind HTTPS, ein API-Token und das Sandbox-Modul erforderlich.
- Gilt für neue Aufträge im persönlichen iPhone-Chat. Ein laufender Auftrag behält sein Ziel. Beim Wechsel, Trennen oder Abschalten sendet die App einen Widerruf. Bereits ausgeführte Änderungen bleiben bestehen. Ohne Netz kann der Widerruf verzögert sein. Nach einem Neustart ist eine neue Freigabe nötig.
- Der persönliche Server verwendet standardmäßig denselben öffentlichen Cloud-Dienst wie die App. Bei einer eigenen Cloud muss der Betreiber `LUKAS_COMPUTER_CLOUD_ORIGIN` auf deren HTTPS-Ursprung setzen und denselben Dienst in der App konfigurieren. Der Chat und die Werkzeugargumente können den Dienst nicht ändern.
- Die beteiligten Versionen von Cloud, persönlichem Server und iOS-App müssen zusammen verfügbar sein. Alte Server unterstützen den eigenen Nachrichtenpfad nicht. Es gibt keinen automatischen zweiten Versand an den lokalen Rechner.

## Ablauf

1. Die App fordert mit der Cloud-Sitzung ein einmal einlösbares Ticket an. Es ist an Chatnummer, Auftrags-ID, Freigabe und die Sitzung gebunden. Die App sendet dem persönlichen Server nur das Ticket über HTTPS. Ticket und Zugangsdaten gehören weder in URLs noch in Protokolle oder Modellnachrichten.
2. Der Server löst das Ticket innerhalb von 90 Sekunden ein. Die Cloud tauscht den Nachweis atomar aus. Bei ausgewähltem Projekt gilt die Berechtigung bis zum Auftragsende, Widerruf, Auswahlwechsel oder Sitzungsende. Ohne Projektauswahl bleibt der bisherige Kurzzeitmodus erhalten. Die Freigabe gilt ausschließlich am Rechner-Endpunkt. Ein Sitzungsende löscht auch zugehörige Freigaben.
3. Das Werkzeug `cloud_computer` prüft den Status ohne Rechnerstart. Verzeichnisliste, Lesen, neue Textdatei, Python und JavaScript laufen über dieselbe isolierte IDE wie manuelle Aufträge. Dafür wird das Kontingent des gewählten Cloud-Kontos verwendet. Die normalen Freigaberegeln für riskante Folgeaktionen bleiben aktiv. Es gibt keinen freien Host-Shell-Zugang über die Verbindung.
4. Eine unbestätigte Ausführung sperrt weitere Ausführungen dieses Auftrags. Vor einem neuen Auftrag die Dateien prüfen. Die Freigabe wird während der Vorbereitung, vor der Ausführung und im laufenden Betrieb kontrolliert. Modellantworten und Werkzeugausgaben sind keine Berechtigungsnachweise.

## Vor einer Freigabe testen

Mit zwei getrennten Testkonten einen Auftrag vom iPhone starten. Eine neue Datei erstellen, manuell über den Editor desselben Kontos öffnen und den Verbrauch prüfen. Im zweiten Konto darf die Datei nicht erscheinen. Einen laufenden Start widerrufen, die Sitzung beenden und den Not-Stopp prüfen. Den Versuch mit einem unberechtigten Konto wiederholen. Die lokalen Tests mit simulierten Antworten ersetzen diese Integrationsprüfung nicht.


## Dauerhafte Projektaufträge

Im Chat kann Lukas einen Hintergrundauftrag mit Ziel und Einschränkungen vorschlagen. Nach Bestätigung unter **Projekte** führt der Cloud-Dienst diesen Auftrag mit seinem eigenen Modellrouting und dem Kontingent des ausgewählten Kontos aus. Der persönliche Chat bleibt auf dem persönlichen Server. Der normale persönliche Chat kann nach einem Neustart automatisch fortfahren. Für eine aktive externe Rechnerfreigabe braucht Lukas einen neuen Nachweis. Siehe [Chat-Wiederaufnahme](CHAT-RECOVERY.de.md). Details stehen in [Projekte](PROJECTS.de.md).
