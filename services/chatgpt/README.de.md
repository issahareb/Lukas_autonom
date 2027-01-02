# L.U.K.A.S. Connect · Vorschau für dein ChatGPT-Abo

[English](README.md) · [OpenAI-Dokumentation](https://developers.openai.com/siwc/token-sharing-open-source/) · [Grenzen der Vorschau](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

**Vorschau für iPhone** · [Hintergrundauftrag mit Werkzeugen, Gedächtnis und Subagenten auf deinem Personal-Server](PERSONAL-AGENT.md). Die Anleitung unten beschreibt den separaten Textmodus von Connect im Dashboard.

Für Nutzer einer eigenen, selbst betriebenen Open-Source-Installation. Du kannst im normalen Dashboard auch am iPhone Textaufträge starten. Auf einem eigenen Rechner mit Browser läuft dafür Connect. Das geht ohne Shadow, PC-Fernsteuerung und API-Schlüssel. Die Anmeldung wurde mit simulierten Antworten geprüft. Der Test mit einem echten Abo steht noch aus. Kommerziell gehostete Dienste brauchen eine gesonderte Freigabe von OpenAI.

## So verbindest du dein Abo

1. Dashboard, Server und Connect müssen aus derselben Version stammen. Du brauchst eine einzelne API-Instanz mit LUKAS_API_TOKEN und HTTPS. HTTP ist nur auf localhost oder 127.0.0.1 erlaubt. Verwende ausschließlich deine eigene, vertrauenswürdige Installation. Sie kann Aufgaben übermitteln und die Ergebnisse sehen.
2. Öffne die geprüfte LUKAS-Connect-Datei auf deinem Rechner mit normalen Benutzerrechten. Lass den Betriebssystemschutz eingeschaltet. Alternativ kannst du unter Windows, macOS oder Linux mit Go ab Version 1.26 im Verzeichnis `services/chatgpt` den Befehl `go run .` ausführen.
3. Öffne **Einstellungen → KI-Verbindungen → ChatGPT-Abo** oder das Modellmenü im Chat. Wähle **Kopplung starten**. Kopiere den privaten Kopplungstext innerhalb von fünf Minuten vollständig in Connect. Gib ihn niemals weiter. Prüfe die angezeigte Lukas-Adresse und bestätige mit **ja**. Übernimm keine fremden Kopplungstexte.
4. Melde dich auf diesem Rechner direkt bei OpenAI an und prüfe die Berechtigung zur Abo-Nutzung. Lass Connect geöffnet. Wähle im Dashboard das Modell, prüfe den Text und drücke **Mit Abo starten**. Nur dieser Text geht an das Modell. Die Automatik ist anfangs ausgeschaltet. Der Abo-Auftrag hat keinen Zugriff auf Browser, Werkzeuge, Anhänge oder frühere Chats.
5. Behalte den Tab für das Ergebnis. Der Auftrag läuft weiter, während das iPhone schläft. Kopiere das Ergebnis vor dem nächsten Auftrag. Trennen löscht das Ergebnis. Strg+C beendet Connect. Nach einem unerwarteten Abbruch kannst du den Zugang in ChatGPT widerrufen.

## Abo-Automatik im Chat

Nach der Kopplung kannst du **Abo-Automatik im Chat** einschalten. Das gewählte Abo-Modell gilt für diesen Tab. Öffne **Zum Chat** und belasse Modell und Denktiefe auf **Auto**. Prüfe den Hinweis über der Eingabe vor dem Senden.

- „Schreibe ein Gedicht über Schnee“ geht als einzelner Text an das Abo. Auf der Abo-Seite kannst du den Auftrag abbrechen oder das Ergebnis kopieren. Es erscheint separat vom Chatverlauf.
- Bei „Schick eine SMS“, Anhängen, einem fest gewählten Modell oder unklaren Aufträgen fragt Lukas vor dem normalen Chatversand nach. Hier können API-Kosten entstehen. Die üblichen Aktionsfreigaben bleiben bestehen.
- Bei aktivierter Automatik öffnet die Startseite gewöhnliche Texte als Entwurf im Chat. `/heute` bleibt lokal. Sprachmodus, Hintergrundaufträge, laufende Werkzeugketten und Antworten auf Freigaben verwenden weiterhin ihre bisherigen Wege und können Kosten verursachen.
- Die Zuordnung nutzt einfache deutsche und englische Sprachmuster und kann sich irren. Bei einer Störung öffne zuerst die Abo-Seite und prüfe den Status. Lukas wiederholt den Auftrag nicht automatisch. Nach Ablauf kannst du die pausierte Automatik ausschalten und neu koppeln.

## Grenzen und Datenschutz

- Die Limits deines Abos und gegebenenfalls freigegebene Zusatzguthaben gelten. Prüfe in ChatGPT die Nutzungseinstellungen. Kein automatischer Wechsel auf API-Abrechnung und keine automatische Wiederholung. Ein Abbruch macht bereits verbrauchtes Kontingent nicht rückgängig.
- Ein Auftrag gleichzeitig und höchstens zehn pro Verbindung. Connect nimmt bis zu 55 Minuten lang Aufträge an. Ein laufender Auftrag kann bei aktiver Verbindung bis zu 90 Minuten dauern. Es gibt keinen serverseitigen Hintergrundmodus bei OpenAI. Die Eingabe ist auf 32.000 und das Ergebnis auf 64.000 UTF-8-Bytes begrenzt. Teilantworten gelten nicht als fertig. Statusabfragen laufen ohne Modell. Bei Verbindungsverlust kann eine neue Kopplung nötig sein.
- Der Server hält die getrennten Zufallsschlüssel und den aktuellen Auftrag bis zu drei Stunden nach der Kopplung im Arbeitsspeicher. Ein Neustart löscht sie. Der Browser speichert seinen Sitzungsschlüssel im Tab. Verwende ein eigenes Browserprofil und dupliziere keine Tabs. Das persönliche Dashboard hat ein Betreiberkennwort und keine Mandantentrennung.
- OpenAI-Tokens bleiben im Arbeitsspeicher von Connect. Nur Gerätekennung, Registrierungskennungen und pseudonyme Kontokennungen liegen im Benutzerkonfigurationsordner unter Lukas-Connect/profile.json. Beim regulären Beenden versucht Connect die Sitzung zu widerrufen. Keine automatische Wiederanmeldung.
- Der Server prüft Not-Stopp, Tagesbudget, Modellrichtlinie und sensible Daten. Die Abo-Nutzung wird getrennt von den API-Kosten behandelt. Keine automatischen Datei-, Bildschirm-, Chat- oder Firmendaten. Gib keine Geheimnisse ein.

Die [Testanleitung](README.md#verification) nutzt ausschließlich synthetische Antworten.
