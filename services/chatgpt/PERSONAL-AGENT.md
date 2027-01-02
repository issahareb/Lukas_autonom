# ChatGPT-Abo für L.U.K.A.S. Personal

Dieser Entwurf verbindet die iPhone-App mit einem einzelnen, selbst betriebenen Personal-Server. Er ist standardmäßig ausgeschaltet. Die Anmeldung auf einem echten iPhone, der Modellzugriff und die Ausführung mit echtem Abo sind noch ungetestet.

## Voraussetzungen

- Eine dauerhaft laufende Personal-Installation mit eigener Datenbank und genau einem API-Prozess. Nur der Kontoinhaber darf diese Umgebung, ihre Zugangsdaten und Werkzeuge kontrollieren. Auch eine selbst verwaltete VM kommt infrage. Keine gemeinsamen Cloud-Worker, Kundenkonten, fremden Auslöser, geteilten Anmeldungen oder replizierten Sitzungen.
- Eine vertrauenswürdige HTTPS-Verbindung vom iPhone bis zur eigenen Installation. Direkten unverschlüsselten Zugriff von außen sperren. Im Proxy keine Header, Inhalte, OAuth-Rückgaben oder Antworten protokollieren. Speicherabbilder und ungeschützten Swap vermeiden.
- Ein für die Funktion berechtigtes ChatGPT-Konto. Die zulässigen Modelle ergeben sich aus dem Konto und der Modellrichtlinie des Servers. Die Berechtigung kann sich ändern.
- Eine App und ein Server mit dem neuen Personal-Modus. Der separate Dashboard-Helfer Connect wird für diesen Weg nicht benötigt.

## Einrichtung auf dem eigenen Server

| Variable | Wert |
| --- | --- |
| `LUKAS_API_TOKEN` | Vorhandener persönlicher Zugangscode der Installation |
| `LUKAS_PERSONAL_PLAN` | `exclusive` nur bei alleiniger Kontrolle dieser Installation |
| `LUKAS_PERSONAL_PLAN_KEY` | Separater zufälliger Schlüssel aus 32 kryptographisch zufälligen Bytes als 64 kleine Hexadezimalzeichen |
| `LUKAS_PERSONAL_PLAN_DIR` | Optionaler dauerhafter Registrierungsordner, standardmäßig `~/.lukas/personal-plan` |

Den Schlüssel im Secret Store der eigenen Installation hinterlegen und ausschließlich im geschützten Eingabefeld der App eintragen. Schlüssel, Anmeldecodes und Tokens gehören weder in den Chat noch in Git. Keine OpenAI-API-Schlüssel für diesen Auftrag konfigurieren. Ein Flag kann die tatsächliche Kontrolle über eine Maschine nicht nachweisen.

## Einen Auftrag starten

1. In der verbundenen Personal-App **Einstellungen → ChatGPT-Abo** oder das Modellmenü öffnen. Den separaten Betreiberschlüssel einmal eingeben. Die App speichert ihn im lokalen Schlüsselbund für diese Serververbindung.
2. **Mit ChatGPT fortfahren** wählen. Die Anmeldung erfolgt im Systembrowser bei OpenAI. Die App empfängt den Rückruf auf der lokalen Loopback-Adresse. Der eigene Server tauscht den kurzlebigen Code mit PKCE ein, prüft die Identität und übernimmt spätere Tokenwechsel.
3. Das gewünschte Modell auswählen, den Auftrag lesen und **Diesen Auftrag im Hintergrund erlauben** aktivieren. Dann **Mit ChatGPT-Abo starten** wählen. Die Freigabe gilt genau für diesen Auftrag. Ein übernommener Textentwurf umfasst weder Anhänge noch den bisherigen Chatverlauf.
4. Sobald der Status **In Arbeit** erscheint, kann die App geschlossen werden. Der Server führt den normalen Lukas-Agentenlauf aus. Werkzeuge, Gedächtnis und Subagenten folgen den üblichen Zugriffsregeln. Kritische Schritte benötigen weiterhin ihre Freigabe. Der Modus startet keine neuen, zeitgesteuerten Ziele und erlaubt keine Befehle direkt auf dem Host.
5. Dasselbe Menü erneut öffnen, um den Stand zu sehen, den Auftrag zu stoppen oder das Ergebnis zu kopieren. Nach unklarer Netzantwort zuerst den Status abrufen. Eine Wiederholung mit einer neuen ID kann bereits ausgeführte Aktionen verdoppeln.

## Daten, Kosten und Stopp

- Die Hintergrundarbeit läuft im eigenen API-Prozess. OpenAI erhält einzelne Anfragen mit dem nötigen Kontext, darunter ggf. Erinnerungen, Werkzeugergebnisse und Bilder. Die Wissenssuche verwendet lokale Text-, Archiv- und Graphdaten. Separat berechnete Embeddings werden in diesem Lauf übersprungen.
- Hauptagent und Unteragenten verwenden dieselbe freigegebene Modellsitzung. Ein Limit, eine abgelaufene Anmeldung oder eine gesperrte Funktion lösen keinen automatischen Wechsel zur API-Abrechnung aus. Freigeschaltete Credits, Werkzeuge externer Dienstleister und Serverbetrieb können Kosten verursachen.
- Unter **Messwerte** stehen Laufzeit, Schritte des Hauptagenten, Modellaufrufe und gemeldete Eingabe- und Ausgabetokens einschließlich Unteragenten. Aufrufe ohne Tokenwerte werden gesondert gezählt. Diese Zahlen sind keine Prozentangabe für das verbleibende Abo.
- Ein Auftrag gleichzeitig. Der nächste Auftrag ersetzt das letzte Ergebnis im Abo-Menü. Agentenfortschritt, ausdrücklich gespeicherte Erinnerungen, Werkzeugprotokolle, Dateien und bereits bewirkte Aktionen können unabhängig davon erhalten bleiben. Abbruch stoppt weitere Arbeit, soweit die Werkzeuge Abbruch unterstützen. Er macht bereits ausgeführte Aktionen nicht rückgängig.
- Der Registrierungsordner enthält die stabile Host-ID, Client-ID, eine pseudonyme Kontobindung und ggf. den Hinweis auf benötigte Einwilligung. Zugangstokens und das letzte Ergebnis des Abo-Menüs bleiben im Arbeitsspeicher. Ein Serverneustart unterbricht die Arbeit und erfordert erneute Anmeldung. Es gibt keine automatische Wiederholung.
- **ChatGPT trennen** stoppt den Auftrag, entfernt die Sitzung und versucht, den Zugriff bei OpenAI zu widerrufen. Bei unbestätigtem Widerruf oder verlorenem Server den Zugriff direkt in ChatGPT entziehen. Das Entfernen des lokalen Schlüssels allein beendet keinen Serverauftrag.

## Technische Einordnung

Die App sendet ausschließlich authentifizierte POST-Anfragen unter `/api/personal-plan/`. Eine Auftrags-ID, Sitzungs-ID und der zuletzt gesehene Auftrag schützen vor doppelter Übermittlung. Der Modellzugriff bleibt auf den asynchronen Kontext des Auftrags begrenzt. L.U.K.A.S. verarbeitet Funktionsaufrufe nach einem abgeschlossenen Antwortstrom und setzt dabei seine bestehenden Regeln durch. Weder der normale Chat noch ein Webhook bekommt Zugriff auf die Abo-Sitzung.

Die synthetischen Testfälle in [personal-plan.test.mjs](personal-plan.test.mjs) und [plan-responses.test.mjs](plan-responses.test.mjs) sind vorbereitet. Der Entwurf enthält keinen Nachweis eines erfolgreichen Live-Laufs oder einer Freigabe für ein gehostetes Produkt.

[OpenAI-Bedingungen](https://openai.com/policies/sign-in-with-chatgpt-terms/) · [Open-Source-Integration](https://developers.openai.com/siwc/token-sharing-open-source/) · [Eigene VM](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) · [Grenzen der Vorschau](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
