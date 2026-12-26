# L.U.K.A.S. Desktop Preview

Windows x64. ZIP vollständig entpacken und LUKAS.exe als normaler Benutzer starten. Der Standardbrowser öffnet eine lokale Seite. Im leeren Testdesktop „Editor öffnen“ ausprobieren. Für Sprache ein funktionierendes Windows-Mikrofon und einen Browser mit deutscher Web Speech API verwenden. „Mikrofon starten“, „Lukas öffne Editor“, dann „Lukas schreibe Hallo Issa“. Bei unterbrochener Erkennung Mikrofon erneut starten. Für andere Programme „Lukas Suche“, „Lukas schreibe Word“, Treffer prüfen, „Lukas Enter“. Bei aktivem Programm „Lukas Taste Steuerung S“, „Lukas rechts 100“ oder „Lukas Klick“. Immer nur einen Befehl sprechen und das Ergebnis prüfen.

Strg+Alt+F8 oder Schließen der Konsole beendet den Prozess. Schließen des Browser-Tabs reicht nicht. Automatisches Ende nach 10 Minuten. Keine erhöhten Rechte. Keine Passwörter diktieren. Browser-Spracherkennung kann Audiodaten an Anbieter senden. Andere Personen und Hintergrundton können Befehle auslösen. Keine automatische Bildschirmanalyse. Vorher ungesicherte Dokumente schließen. Nicht auf produktiven Geräten einsetzen.

## Optionaler Einzelbenutzer-Test
Nur auf eigener vertrauenswürdiger HTTPS-Instanz mit einer API-Replik, LUKAS_API_TOKEN und LUKAS_SHADOW=1. Frontend und API aus demselben Branch bereitstellen. Auf dem Handy angemeldet /desktop öffnen. Kopplung starten und innerhalb von 90 Sekunden Adresse und Einmalcode auf dem PC eingeben. Dialog prüfen. Server und eingeloggter Bediener können den PC über Tastatur und Maus weitreichend steuern. Nur eigene Server koppeln. Keine Warteschlange, kein automatisches Wiederholen. Weiterleitung bestätigt keine Ausführung. Keine Integration in den normalen KI-Chat. Sitzungsende am PC kontrollieren.

## Build
Go 1.24.4, im Verzeichnis services/shadow unter Linux:

    go test ./...
    GOOS=windows GOARCH=amd64 go vet ./...
    GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o LUKAS.exe .

Relay-Test im Repository nach npm ci mit Node 24: node services/shadow/relay.test.mjs
