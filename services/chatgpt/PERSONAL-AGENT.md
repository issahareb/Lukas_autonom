# ChatGPT-Abo im normalen Lukas-Chat

Im iPhone-Chat lässt sich für neue Nachrichten zwischen **Lukas-Kontingent** und **ChatGPT-Abo** wechseln. Entwurf, Gesprächs-ID, gespeicherte Nachrichten und Dateizuordnungen bleiben erhalten. Ein Wechsel versendet keine Nachricht. Ein Auftrag behält den beim Senden gewählten Weg. Weder ein Modellfehler noch eine Sperre oder ein Abo-Limit veranlassen einen Wechsel auf ein anderes Kontingent.

## Welcher Teil arbeitet wo?

| Auswahl | Modellaufrufe und Ablauf | Werkzeuge und Gedächtnis | Nach dem Wegwischen der App |
| --- | --- | --- | --- |
| Lukas-Kontingent | Bestehender Lukas-Server mit seiner normalen Abrechnung oder dem eingerichteten Anbieterschlüssel | Je nach Installation und Rechten | Ein vom Server angenommener normaler Chat-Auftrag kann weiterarbeiten |
| ChatGPT-Abo in der gemeinsamen Lukas-Cloud (gesperrt) | Nach Freigabe übernimmt der Ausführungsdienst vor dem ersten Modellaufruf | Vorhandene Lukas-Werkzeuge, Gedächtnis und Unteragenten nach Auswahl und Berechtigung | Nach bestätigter Übergabe kann der Auftrag bis zum Abschluss oder Ablauf weiterlaufen |
| ChatGPT-Abo mit Lukas-Konto auf dem iPhone | Das iPhone ruft OpenAI direkt auf | Der angemeldete Lukas stellt Kontext bereit und führt einzelne erlaubte Werkzeuge aus | Die lokale Steuerung endet. Bereits ausgeführte Aktionen bleiben wirksam |
| ChatGPT-Abo vor der Lukas-Anmeldung | Dasselbe Eingabefeld mit lokalem Speicher und ohne eigenes Backend | Nur lokale Funktionen und eigene Notizen, kein Zugriff auf fremde Konten | Die lokale Steuerung endet |
| ChatGPT-Abo mit eigenem Personal-Server | Ein ausdrücklich autorisierter Auftrag auf dem selbst kontrollierten Server | Bestehender Personal-Agent mit seinen Zugriffsregeln | Der laufende Server kann den angenommenen Auftrag fertigstellen |

Für den Zugang auf dem Gerät ist kein bezahlter Lukas-Tarif nötig. Die Anmeldung bei ChatGPT eröffnet keinen Zugriff auf die ChatGPT-Unterhaltungen oder Erinnerungen einer Person. Verfügbarkeit und Modelle hängen von ihrem Konto und den Vorgaben von OpenAI ab.

## Wechsel mit einem Lukas-Konto

1. Im bestehenden Chat neben der Eingabe **Lukas** antippen und **Mit ChatGPT fortfahren** wählen. Die Anmeldung erfolgt über den Systembrowser mit lokalem Rückruf, PKCE und Prüfung der signierten Identität. Die ChatGPT-Zugangsdaten liegen im gerätegebundenen Schlüsselbund. Sie gehen nicht an die Lukas-Cloud.
2. Modell und Optionen prüfen. **ChatGPT-Abo** auswählen. Der Chat bleibt offen. Der Schalter zeigt den gewählten Weg an. Für den Rückwechsel **ChatGPT → Lukas-Kontingent** wählen. Die Auswahl wird für dieses Lukas-Konto auf dem iPhone gespeichert. Beim Trennen bleiben vorhandene Lukas-Gespräche und Erinnerungen erhalten.
3. Beim Senden speichert Lukas die Nachricht in der aktuellen Unterhaltung. Das iPhone übermittelt den relevanten bisherigen Verlauf, Anhänge, freigegebene Erinnerungen und benötigte Werkzeugergebnisse an OpenAI. Die Antwort wird mit den Werkzeugschritten in genau dieser Unterhaltung gespeichert. Die Auftrags-ID ermöglicht eine Zuordnung auch dann, wenn die Empfangsbestätigung verloren geht.
4. Über **Gedächtnis nutzen** lässt sich der Zugriff auf bestehende Lukas-Erinnerungen steuern. Die Suche verwendet die kontogebundene Auswahl und die Textsuche ohne einen zusätzlichen kostenpflichtigen Embedding-Aufruf. Neue Erinnerungen und Löschungen brauchen eine Bestätigung. Inhalte, die im bisherigen Verlauf stehen, bleiben Teil des Chatkontexts.
5. Die Option **Lukas-Werkzeuge nutzen** erlaubt den freigeschalteten Werkzeugen des Kontos, Anfragen auszuführen. Dazu gehören je nach Konto und Konfiguration Websuche, Seitenabruf, Dateiverarbeitung auf dem Lukas-Rechner, Skills, MCP-Verbindungen und Auftragsplanung. Für Skills eine explizite Auswahl oder einen bereits ausgewählten Skill verwenden. Eine zusätzliche kostenpflichtige Modellauswahl im Hintergrund entfällt. Unbekannte, gesperrte oder nicht verfügbare Werkzeuge bleiben gesperrt.
6. Bei sensiblen oder kostenpflichtigen Aktionen zeigt das iPhone die konkrete Anfrage zur einmaligen Freigabe. Bereits freigegebene externe Leistungen können das Lukas-Kontingent oder ein eigenes Anbieterkonto belasten. Später ausgeführte, separat geplante Lukas-Aufträge nutzen die dafür ausgewiesene Lukas-Abrechnung. Die ChatGPT-Anmeldung wird dafür nicht weitergegeben.
7. Unteragenten erhalten getrennte Teilaufträge mit eigenen Werkzeugschritten. Sie können parallel arbeiten, erlaubte Such- und Lesewerkzeuge verwenden und Ergebnisse an den Hauptagenten zurückgeben. Sie können weder weitere Unteragenten starten noch Kosten oder Änderungen freigeben. Anzahl und Parallelität folgen dem Auftrag, dem verbleibenden Aufrufbudget, der Geräteleistung und dem Energiesparzustand. Die Voreinstellung von 24 Modellaufrufen je Auftrag lässt sich zwischen 4 und 96 einstellen. Alle Unteragenten teilen sich dieses Budget mit dem Hauptagenten. Mindestens ein Aufruf bleibt für dessen Abschluss reserviert.
8. **Nach App-Wechsel weiterarbeiten** gilt nur für die nächste Anfrage. Ab iOS 26 kann die App zusätzliche Zeit mit sichtbarem Fortschritt anfordern. Bei Ablehnung oder auf älteren Geräten ist eventuell nur ein kurzes Zeitfenster verfügbar. iOS entscheidet über die tatsächliche Laufzeit. Beim erzwungenen Beenden startet Lukas den Auftrag nicht automatisch neu.

### Grenzen und Betrieb

- Das Konto bleibt an die aktuelle Lukas-Sitzung, die entsperrte Unterhaltung und die konkrete Auftrags-ID gebunden. KI-Freigabe, Not-Stopp und Werkzeugberechtigungen werden erneut geprüft. Bei Anmeldung in einem anderen Konto werden keine alten Chats oder Zutrittsdaten übernommen.
- Bei direkter iPhone-Ausführung hält der Cloud-Dienst nur den laufenden Werkzeugkontext im Prozess. Fünf Minuten Inaktivität oder insgesamt zwanzig Minuten beenden die Sitzung. Eine einzelne Aktionsfreigabe verfällt nach zwei Minuten. Das Datenbankschema ergänzt eine optionale Auftrags-ID mit eindeutigem Index für die Wiederholungssperre. Es wurde hier keine reale Datenbank geändert.
- Im Konto-Chat kann das Gerät Text, Bilder und PDFs an ein dafür geeignetes Modell übermitteln. Für eingebettete Bilder und PDFs zusammen stehen höchstens 16 MiB kodierte Daten pro Anfrage zur Verfügung. Beim Überschreiten wird auf den Anhang in Lukas verwiesen. Vor der Anmeldung ist ein einzelnes aufbereitetes Foto möglich. Bilderzeugung, Video und Sprache laufen über separate Produkte und werden nicht automatisch dem ChatGPT-Abo zugeordnet.
- **Letzter iPhone-Auftrag** zeigt Werkzeugschritte, Laufzeit, Unteragenten und Modellaufrufe einschließlich gemeldeter Tokens. Eine exakte Abo-Prozentangabe lässt sich daraus nicht ableiten. Für einen späteren Vergleich in beiden Apps mit gleichem Modell, identischem Auftrag und frischem Kontext starten. Gleichzeitige Nutzung und verzögerte Kontingentanzeigen berücksichtigen.

## Cloud-Ausführung mit dem eigenen Abo

**Standardmäßig gesperrt.** Ohne konfigurierte Anbieteranbindung meldet `GET /api/cloud/plan-continuation` für angemeldete Nutzer `available: false`. Der Übergabe-Endpunkt lehnt Anfragen mit HTTP 403 ab. Weder ein Tarif noch ein vom Client gesetztes Feld aktiviert den Dienst. Die iPhone-Anmeldung bleibt auf dem Gerät.

### Nach der Freigabe

1. Im normalen Chat **ChatGPT-Abo** wählen. Nur für freigeschaltete Konten mit eigener Cloud-Berechtigung erscheint die Option **In der Lukas-Cloud ausführen**. Sie gilt für den nächsten Auftrag im aktuellen Chat und wird beim Senden verbraucht.
2. Die App reicht die Frage vor dem ersten Modellaufruf mit `POST /api/cloud/direct/:id/handoff` ein. Die Cloud bestätigt erst, nachdem Frage, Dateizuordnung und Auftrag gemeinsam in PostgreSQL gespeichert sind. Jetzt kann die App beendet werden. Eine laufende iPhone-Aufgabe wechselt beim Schließen nicht selbstständig in die Cloud.
3. Im selben Chat zeigt Lukas den Fortschritt und bei Bedarf die genaue Aktion zur Freigabe. Das Konto, die ursprüngliche Lukas-Sitzung, die Auftrags-ID, die Frage und die Berechtigung müssen übereinstimmen. Eine Freigabe gilt für genau eine Aktion. Nach zwei Minuten ohne Bestätigung wird sie abgelehnt. Der Auftrag kann ohne diese Aktion weiterarbeiten.
4. Über **Stopp** endet der Auftrag. Not-Stopp, Abmeldung, Entzug der KI-Freigabe, Sperren des Chats oder Abschalten der Funktion stoppen betroffene Aufträge. **ChatGPT trennen** beendet außerdem die Cloud-Aufträge dieser Lukas-Sitzung. Bereits übermittelte Aktionen können wirksam bleiben.

### Ablauf und Wiederanlauf

- Der Auftrag läuft höchstens 20 Minuten ab Beginn der Übergabe oder bis zum früheren Ende der Sitzung. Die Cloud verarbeitet die Schritte der Unteragenten nacheinander. Das Modellbudget gilt gemeinsam und lässt mindestens einen Aufruf für die Abschlussantwort übrig. Kostenpflichtige Werkzeuge bleiben gesondert freigabepflichtig.
- Die Warteschlange enthält Kennungen und Steuerdaten. Unfertige Arbeit einschließlich ausstehender Werkzeugdaten wird gesondert mit einem aus `LUKAS_CLOUD_SECRET` abgeleiteten Schlüssel verschlüsselt. Der Verlauf und die gewählten Anhänge werden aus dem Chat geladen. Nach Abschluss oder Abbruch wird der Zwischenstand gelöscht. Der technische Status wird bei der stündlichen Bereinigung frühestens einen Tag nach Ablauf entfernt.
- Jede Instanz erhält ein befristetes Ausführungsrecht für einen Schritt. Ein Neustart kann den letzten gesicherten Stand übernehmen. Bei ungewissem Ausgang eines bereits versandten Schritts endet die Ausführung mit `uncertain`. Weder ein verlorener Empfangsbeleg noch ein unbekanntes Ergebnis lösen einen erneuten Versand oder einen Wechsel der Abrechnung aus.
- Die Anbieteranbindung benötigt das freigegebene Verfahren für die Zuordnung eines Abos und den authentifizierten Versand. Das im Entwurf enthaltene Responses-Format ist nur bei entsprechendem Freigabeumfang einsetzbar. Sprachausgabe und Medienerzeugung sind separat.

[Anbieteranbindung](PLAN-PROVIDER.md) · [Vorprüfung, Pilotkonto, Freischaltung und Abschaltung](PLAN-ACTIVATION.md)

## Eigener Personal-Server

Dieser Weg ist standardmäßig ausgeschaltet und erfordert einen einzelnen, selbst betriebenen Personal-Server.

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

### Im vorhandenen Gespräch arbeiten

1. Unter **Einstellungen** oder im Modellmenü das ChatGPT-Abo öffnen. Den separaten Betreiberschlüssel einmal koppeln und **Mit ChatGPT fortfahren** wählen. Der selbst kontrollierte Personal-Server tauscht den Code ein, prüft die Identität und übernimmt spätere Tokenwechsel.
2. Das gewünschte Modell aktivieren und im normalen Gespräch schreiben. Die Freigabe zeigt Nachricht, Anhänge, Server und Modell und gilt genau für diesen Hintergrundauftrag. Der Server muss die gemeinsame Chat-Funktion unterstützen. Alte Versionen lösen keinen isolierten Ersatzauftrag aus.
3. Geeignete Anhänge sind UTF-8-Text, PNG, JPEG, GIF und WebP. PDF, Video, lokale Befehle und verknüpfte Meldungen sind in diesem Weg ausgeschlossen. Der Server führt den normalen Lukas-Agenten mit seinem Gedächtnis und seinen Werkzeugregeln aus. Kritische Schritte benötigen weiterhin eine Freigabe.
4. Nach bestätigter Annahme kann die App geschlossen werden. Der Server speichert die Antwort im selben Gespräch. Bei Netzverlust zuerst nach dem Status sehen. Ein neuer Auftrag kann bereits ausgeführte Aktionen wiederholen.
5. **Stopp** beendet die weitere Ausführung, soweit die Werkzeuge einen Abbruch unterstützen. Bei einem Verbindungsverlust kann der Server bis zum Eingang des Stopps weiterarbeiten. Das Trennen entfernt die Sitzung und versucht, den Zugriff bei OpenAI zu widerrufen. Zugangstokens liegen nur im Arbeitsspeicher. Ein Serverneustart erfordert eine neue Verbindung.

## Referenzen

- [OpenAI – Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/)
- [Unterstützte Eingaben und Werkzeuge](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [OpenAI – Bedingungen für die Anbindung](https://openai.com/policies/sign-in-with-chatgpt-terms/)
- [Apple – Länger laufende iOS-Aufträge](https://developer.apple.com/documentation/backgroundtasks/performing-long-running-tasks-on-ios-and-ipados)
