# ChatGPT-Abo in L.U.K.A.S.

Im Entwurf gibt es zwei getrennte Wege. Für den direkten Chat reicht ein iPhone mit Internet und einem berechtigten ChatGPT-Konto. Die zweite Variante setzt eine eigene Personal-Installation voraus und kann dort auch nach dem Beenden der App weiterarbeiten. Beide Wege benötigen einen echten Anmelde- und Gerätetest vor Veröffentlichung.

## Direkt auf dem iPhone

1. Auf dem Startbildschirm **ChatGPT-Abo nutzen** wählen. Das geht vor einer Lukas-Anmeldung und ohne bezahlten Lukas-Tarif. In der gehosteten App stehen zusätzlich der **ChatGPT**-Button im Chat und der Eintrag in den Einstellungen zur Verfügung. Beim Wechsel aus dem Chat kann ein reiner Textentwurf übernommen werden. Er wird erst nach dem Tippen auf Senden übermittelt. Der Direktchat ist vom normalen Lukas-Chat getrennt.
2. **Mit ChatGPT fortfahren** öffnet die Anmeldung bei OpenAI. Die App verarbeitet den lokalen Rückruf mit PKCE, prüft die signierte Identität und lädt die angebotenen Modelle. Zugangsdaten verbleiben im gerätegebundenen Schlüsselbund. Weder ein eigener Server noch ein API-Schlüssel oder ein Lukas-Betreiberschlüssel sind dafür nötig.
3. Modell auswählen und eine Nachricht eingeben. Ein optionales Foto wird auf dem Gerät neu kodiert und nur für diesen Auftrag zur Analyse an OpenAI gesendet. Die letzten vier abgeschlossenen Frage-Antwort-Paare können innerhalb des Kontextbudgets erneut mitgehen. Fotos, interne Werkzeugdaten und frühere abgebrochene Anfragen gehören nicht zum Folgekontext.
4. Über **Optionen** pro Auftrag die gewünschten Berechtigungen setzen. Lukas kann auf dem Gerät rechnen und die lokale Uhrzeit ermitteln. Die Suche in selbst angelegten Notizen und bis zu drei unabhängige Unteragenten sind optional. Jeder Unteragent sieht den vom Hauptagenten formulierten Teilauftrag und hat keine eigenen Werkzeuge. Antworten können Informationen aus freigegebenen Notizen enthalten. Serverwerkzeuge wie Postfach, Browser, Shell oder Cloud-Computer stehen hier nicht zur Verfügung.
5. Mit **Nach App-Wechsel weiterarbeiten** darf genau dieser Auftrag im Hintergrund fortfahren. Unter iOS 26 kann die App zusätzliche Zeit mit sichtbarem Fortschritt anfordern. Bei Ablehnung oder auf älteren Geräten bleibt gegebenenfalls nur ein kurzes Zeitfenster. iOS entscheidet über die tatsächliche Laufzeit. Beim erzwungenen Beenden endet die lokale Ausführung. Ein abgebrochener Auftrag wird nicht automatisch neu gesendet.
6. **Messwerte** zeigt die zuletzt gestartete Aufgabe einschließlich Unteragenten. Aufgeführt sind Laufzeit, Werkzeugschritte, Modellaufrufe und gemeldete Tokens. Anfragen ohne vollständige Verbrauchswerte werden separat ausgewiesen. Daraus lässt sich keine genaue prozentuale Abo-Belastung ableiten.

### Daten und Kosten auf dem iPhone

Der Direktchat sendet Modellanfragen vom Gerät an OpenAI. Er übergibt keine ChatGPT-Zugangsdaten oder Direktaufträge an einen Lukas-Server. Er verwendet keinen automatischen Wechsel auf einen API-Schlüssel oder einen anderen Anbieter. Es gelten die Limits und eventuell freigegebenen Credits des eigenen ChatGPT-Kontos. Ein Stopp kann bereits verbrauchtes Kontingent nicht zurückholen.

Verlauf, eigene Notizen und die letzten Messwerte liegen lokal in einer geschützten Datei außerhalb der Gerätesicherung. Die App trennt das Profil vor der Anmeldung von den einzelnen Lukas-Konten und prüft beim Öffnen die Bindung an das verbundene ChatGPT-Konto. **Chat löschen** behält die Notizen. **Trennen und löschen** löscht die lokalen Inhalte, entfernt die Sitzung und versucht, den Zugriff bei OpenAI zu widerrufen. Beim Abmelden aus dem gehosteten Lukas werden die lokalen Daten und Zugangsdaten des zugehörigen Profils entfernt.

### Vergleich mit der ChatGPT-App

Für einen späteren Vergleich in beiden Apps einen frischen Chat mit demselben verfügbaren Modell und demselben Text starten. Im Direktchat zunächst Foto, Gedächtnis und Unteragenten ausschalten. Danach jeweils nur eine Option ändern. Startzeit, Ergebnisqualität, Dauer und vor und nach jedem Lauf den verfügbaren Kontingentstand dokumentieren. Andere parallele Nutzung und verzögerte Quotenanzeigen können den Vergleich verfälschen. Ein echtes Abo wird für diese Tests erst nach ausdrücklicher Freigabe genutzt.

## Personal-Server für längere Hintergrundaufträge

Dieser zweite Weg ist standardmäßig ausgeschaltet und erfordert einen einzelnen, selbst betriebenen Personal-Server.

### Voraussetzungen für den Personal-Server

- Eine dauerhaft laufende Personal-Installation mit eigener Datenbank und genau einem API-Prozess. Nur der Kontoinhaber darf diese Umgebung, ihre Zugangsdaten und Werkzeuge kontrollieren. Auch eine selbst verwaltete VM kommt infrage. Keine gemeinsamen Cloud-Worker, Kundenkonten, fremden Auslöser, geteilten Anmeldungen oder replizierten Sitzungen.
- Eine vertrauenswürdige HTTPS-Verbindung vom iPhone bis zur eigenen Installation. Direkten unverschlüsselten Zugriff von außen sperren. Im Proxy keine Header, Inhalte, OAuth-Rückgaben oder Antworten protokollieren. Speicherabbilder und ungeschützten Swap vermeiden.
- Ein für die Funktion berechtigtes ChatGPT-Konto. Die zulässigen Modelle ergeben sich aus dem Konto und der Modellrichtlinie des Servers. Die Berechtigung kann sich ändern.
- Eine App und ein Server mit dem neuen Personal-Modus. Der separate Dashboard-Helfer Connect wird für diesen Weg nicht benötigt.

### Einrichtung auf dem eigenen Server

| Variable | Wert |
| --- | --- |
| `LUKAS_API_TOKEN` | Vorhandener persönlicher Zugangscode der Installation |
| `LUKAS_PERSONAL_PLAN` | `exclusive` nur bei alleiniger Kontrolle dieser Installation |
| `LUKAS_PERSONAL_PLAN_KEY` | Separater zufälliger Schlüssel aus 32 kryptographisch zufälligen Bytes als 64 kleine Hexadezimalzeichen |
| `LUKAS_PERSONAL_PLAN_DIR` | Optionaler dauerhafter Registrierungsordner, standardmäßig `~/.lukas/personal-plan` |

Den Schlüssel im Secret Store der eigenen Installation hinterlegen und ausschließlich im geschützten Eingabefeld der App eintragen. Schlüssel, Anmeldecodes und Tokens gehören weder in den Chat noch in Git. Keine OpenAI-API-Schlüssel für diesen Auftrag konfigurieren. Ein Flag kann die tatsächliche Kontrolle über eine Maschine nicht nachweisen.

### Einen Auftrag auf dem Personal-Server starten

1. In der verbundenen Personal-App **Einstellungen → ChatGPT-Abo** oder das Modellmenü öffnen. Den separaten Betreiberschlüssel einmal eingeben. Die App speichert ihn im lokalen Schlüsselbund für diese Serververbindung.
2. **Mit ChatGPT fortfahren** wählen. Die Anmeldung erfolgt im Systembrowser bei OpenAI. Die App empfängt den Rückruf auf der lokalen Loopback-Adresse. Der eigene Server tauscht den kurzlebigen Code mit PKCE ein, prüft die Identität und übernimmt spätere Tokenwechsel.
3. Das gewünschte Modell auswählen, den Auftrag lesen und **Diesen Auftrag im Hintergrund erlauben** aktivieren. Dann **Mit ChatGPT-Abo starten** wählen. Die Freigabe gilt genau für diesen Auftrag. Ein übernommener Textentwurf umfasst weder Anhänge noch den bisherigen Chatverlauf. Optional vor der Freigabe über **Foto zur Analyse auswählen** ein einzelnes Bild anfügen. Die Vorschau zeigt die neu kodierte JPEG-Datei. Ein Wechsel des Fotos oder des Modells setzt die Freigabe zurück.
4. Sobald der Status **In Arbeit** erscheint, kann die App geschlossen werden. Der Server führt den normalen Lukas-Agentenlauf aus. Werkzeuge, Gedächtnis und Subagenten folgen den üblichen Zugriffsregeln. Kritische Schritte benötigen weiterhin ihre Freigabe. Der Modus startet keine neuen, zeitgesteuerten Ziele und erlaubt keine Befehle direkt auf dem Host.
5. Dasselbe Menü erneut öffnen, um den Stand zu sehen, den Auftrag zu stoppen oder das Ergebnis zu kopieren. Nach unklarer Netzantwort zuerst den Status abrufen. Eine Wiederholung mit einer neuen ID kann bereits ausgeführte Aktionen verdoppeln.

### Medien auf dem Personal-Server

Das iPhone bereitet ein gewähltes Foto lokal auf, entfernt die ursprünglichen Metadaten und begrenzt das JPEG auf 1.500.000 Bytes. Erst nach Freigabe erhält der Server das Bild. Das Modell muss Bildeingaben verarbeiten können. Sichtbare vertrauliche Inhalte vorher unkenntlich machen. Die Bilddaten selbst werden nicht auf Geheimnisse geprüft.

Die [Vorschau](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) unterstützt derzeit keine Bilderzeugung, generative Bildbearbeitung, Audio- oder Videoeingabe oder Transkription über diese Anmeldung. Die separate [Bilder-API](https://developers.openai.com/api/docs/guides/image-generation) erfordert eigenen Modellzugang und wird separat abgerechnet. Der Abo-Auftrag schaltet diesen Weg nicht automatisch ein.

### Daten, Kosten und Stopp auf dem Personal-Server

- Die Hintergrundarbeit läuft im eigenen API-Prozess. OpenAI erhält einzelne Anfragen mit dem nötigen Kontext, darunter ggf. Erinnerungen, Werkzeugergebnisse und Bilder. Die Wissenssuche verwendet lokale Text-, Archiv- und Graphdaten. Separat berechnete Embeddings werden in diesem Lauf übersprungen. Die Lukas-Websuche lässt in diesem Modus die kostenpflichtigen Such-APIs von Brave und Modellanbietern aus. Suchbegriffe können an öffentliche Suchdienste gehen.
- Hauptagent und Unteragenten verwenden dieselbe freigegebene Modellsitzung. Ein Limit, eine abgelaufene Anmeldung oder eine gesperrte Funktion lösen keinen automatischen Wechsel zur API-Abrechnung aus. Freigeschaltete Credits, Werkzeuge externer Dienstleister und Serverbetrieb können Kosten verursachen.
- Unter **Messwerte** stehen Laufzeit, Schritte des Hauptagenten, Modellaufrufe und gemeldete Eingabe- und Ausgabetokens einschließlich Unteragenten. Aufrufe ohne Tokenwerte werden gesondert gezählt. Diese Zahlen sind keine Prozentangabe für das verbleibende Abo.
- Ein Auftrag gleichzeitig. Der nächste Auftrag ersetzt das letzte Ergebnis im Abo-Menü. Agentenfortschritt, ausdrücklich gespeicherte Erinnerungen, Werkzeugprotokolle, Dateien und bereits bewirkte Aktionen können unabhängig davon erhalten bleiben. Abbruch stoppt weitere Arbeit, soweit die Werkzeuge Abbruch unterstützen. Er macht bereits ausgeführte Aktionen nicht rückgängig.
- Der Registrierungsordner enthält die stabile Host-ID, Client-ID, eine pseudonyme Kontobindung und ggf. den Hinweis auf benötigte Einwilligung. Zugangstokens und das letzte Ergebnis des Abo-Menüs bleiben im Arbeitsspeicher. Ein Serverneustart unterbricht die Arbeit und erfordert erneute Anmeldung. Es gibt keine automatische Wiederholung.
- **ChatGPT trennen** stoppt den Auftrag, entfernt die Sitzung und versucht, den Zugriff bei OpenAI zu widerrufen. Bei unbestätigtem Widerruf oder verlorenem Server den Zugriff direkt in ChatGPT entziehen. Das Entfernen des lokalen Schlüssels allein beendet keinen Serverauftrag.

## Technische Einordnung

Die App sendet ausschließlich authentifizierte POST-Anfragen unter `/api/personal-plan/`. Eine Auftrags-ID, Sitzungs-ID und der zuletzt gesehene Auftrag schützen vor doppelter Übermittlung. Der Modellzugriff bleibt auf den asynchronen Kontext des Auftrags begrenzt. L.U.K.A.S. verarbeitet Funktionsaufrufe nach einem abgeschlossenen Antwortstrom und setzt dabei seine bestehenden Regeln durch. Weder der normale Chat noch ein Webhook bekommt Zugriff auf die Abo-Sitzung.

## Lokale Tests und späterer Verbrauchsvergleich

Im eingerichteten Repository laufen die Tests mit `NODE_ENV=production node --import tsx --test services/chatgpt/*.test.mjs`. [Anmeldung und Auftragsstatus](personal-plan.test.mjs), [Verbindungsabbruch](plan-connection.test.mjs), [Modellantworten](plan-responses.test.mjs) und [Dashboard-Connect](relay.test.mjs) verwenden lokale Daten. Im Verbindungstest läuft ein HTTP-Server auf der Loopback-Adresse. Modellantworten, Gedächtnisinhalte und die delegierte Tätigkeit sind simuliert. Ein erfolgreicher Geräte- oder Abo-Livetest steht aus.

Für einen späteren Vergleich in beiden Apps einen neuen Chat öffnen und denselben Auftrag mit denselben Eingaben starten. Beispiele für einen kontrollierten Vergleich sind eine Rechnung aus den drei Posten 18,50 €, 7,20 € und 3,30 € oder die Übertragung einer identischen, synthetischen Tabelle aus einem Foto. Für einen separaten Hintergrundtest den Auftrag nach Bestätigung schließen und nach dem Wiederöffnen Ergebnis und Anzahl der Ausführungen prüfen. Keine echten Geschäftsdaten verwenden.

Je Lauf Modell, Uhrzeit, Erfolg, Dauer, verfügbare Tokenwerte und Änderungen der zugehörigen Kontingentanzeige getrennt festhalten. Andere aktive Aufträge und unterschiedliche Kontingente können den Vergleich verfälschen. Fehlende Messwerte offen lassen. Die in Lukas gemessenen Tokens erlauben keine direkte Umrechnung in Abo-Prozente.

Für gehostete oder kostenpflichtige Produkte gibt es das [Interessenformular](https://openai.com/form/sign-in-with-chatgpt-interest/). Eine Einreichung bestätigt weder die Freigabe der Betriebsart noch zusätzliche Medienfunktionen.

[OpenAI-Bedingungen](https://openai.com/policies/sign-in-with-chatgpt-terms/) · [Open-Source-Integration](https://developers.openai.com/siwc/token-sharing-open-source/) · [Eigene VM](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) · [Grenzen der Vorschau](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
