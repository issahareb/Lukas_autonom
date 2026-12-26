# Gmail, Drive und Google Ads mit Lukas verbinden

[English](PLUGINS.md#connect-google-on-an-iphone-or-desktop) · [Projektübersicht](../../README.de.md)

## Ich möchte mein Konto verbinden

Öffne **Mehr → Plugins → Gmail** oder **Google Drive**. Prüfe, welche Daten Lukas lesen darf. Tippe auf **Mit Google verbinden**. Wähle dein Konto bei Google und bestätige den Zugriff im selben Browser innerhalb von zehn Minuten. Wiederhole das für jeden gewünschten Dienst einzeln. Gmail und Drive geben nur Metadaten frei. Dein Google-Passwort bleibt bei Google.

## Ich betreibe die Installation selbst

Wenn **Google einmal einrichten** erscheint, fehlt dieser Installation eine eigene Google-App. Bei einem zentralen Dienst richtet der Anbieter diese vorab ein. Gib App-Zugangsdaten ausschließlich auf deiner eigenen, vertrauenswürdigen Installation ein.

1. Kopiere die angezeigte Rücksprungadresse. Sie muss genau dem Muster `https://deine-domain/api/plugins/google/callback` entsprechen. Für MCP gilt eine separate Adresse.
2. Wähle in der [Google Cloud Console](https://console.cloud.google.com/apis/library) dein Projekt. Aktiviere nur die benötigten APIs. Lege in der Google Auth Platform App-Name, Zielgruppe und Datenzugriff fest. Je nach Status verlangt Google Testnutzer oder eine Verifizierung.
3. Erstelle unter [Clients](https://console.cloud.google.com/auth/clients) einen OAuth-Client vom Typ **Webanwendung**. Füge die kopierte Adresse als autorisierte Weiterleitungs-URI ein. Speichere die JSON-Datei geschützt in der Dateien-App.
4. Wähle diese Datei in Lukas aus oder trage Client-ID und Client-Secret manuell ein. Der Browser liest die Datei lokal und sendet nur die beiden Zugangsdaten, die Rücksprungadresse und den Versionsstand der Einstellungen an deine Installation. Halte die Datei aus Chats und geteilten Ordnern fern.
5. Verbinde die gewünschten Konten wie oben beschrieben. Google Ads braucht zusätzlich Entwicklertoken, unterstützte API-Version und Kundennummer. Die Verwaltungskonto-ID ist optional. Änderungen an Kampagnen sind standardmäßig deaktiviert.

## Zugang ändern oder entfernen

Trenne alle verbundenen Konten und schließe laufende Anmeldungen ab oder lass sie ablaufen. Entferne anschließend die gespeicherten App-Einstellungen in der Plugin-Ansicht. Widerrufe alte Zugriffe auch [bei Google](https://myaccount.google.com/connections) und deaktiviere ausgediente Client-Secrets.

Für die Einrichtung im Dashboard braucht der Betreiber eine öffentliche HTTPS-Adresse und einen stabilen Tresorschlüssel. Servervorgaben haben je Einstellungsgruppe Vorrang. Unvollständige Vorgaben müssen dort ergänzt oder entfernt werden. Entferne gespeicherte Einstellungen vor dem Wechsel auf Servervorgaben, damit sie nach deren Entfernung nicht erneut aktiv werden.
