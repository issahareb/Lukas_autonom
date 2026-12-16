# Telnyx-Telefonie

`LUKAS_TELEFON_ANBIETER=telnyx` aktiviert Telnyx. Ohne diesen Schalter bleibt Twilio aktiv.

Servervariablen: `TELNYX_API_KEY`, `TELNYX_NUMMER` (E.164), `TELNYX_APP_ID`, `TELNYX_PUBLIC_KEY`, vorhandener OpenAI-Key, `OPENAI_PROJECT_ID`, `OPENAI_WEBHOOK_SECRET`. `LUKAS_LIVE_MODEL=gpt-live-1` und `LUKAS_LIVE_VOICE=cedar` gelten gemeinsam für Telefon, Dashboard und Sprachwidget. Frühere `LUKAS_TELEFON_MODELL`-/`LUKAS_REALTIME_*`-Werte werden im Live-Pfad nicht verwendet.

Die TeXML-Anwendung benötigt ein aktives Outbound Voice Profile und eine zugeordnete Voice-Rufnummer. Ihre Voice URL ist `https://<LUKAS-DOMAIN>/api/telefon/telnyx/texml`, Methode POST. Das OpenAI-Projekt muss `live.transport.incoming` an `https://<LUKAS-DOMAIN>/api/telefon/eingehend` zustellen. Keine Aufzeichnung wird aktiviert.

Eingehende TeXML-Anfragen werden über Ed25519 und den Zeitstempel geprüft. Der exakte form-encoded Body bleibt dafür erhalten. Nur die konfigurierte Connection und Rufnummer werden akzeptiert. Die Antwort verbindet zum OpenAI-SIP-Ziel über TLS. Der signierte `X-Lukas-Context` korreliert Richtung, Teilnehmer und Anlass; OpenAI muss diesen SIP-Header im signierten Incoming-Webhook zustellen. Ein fehlender oder manipulierter Kontext wird im Telnyx-Modus abgewiesen. SIP-Caller-ID allein beweist weiterhin keine Identität: `LUKAS_TELEFON_STRENG` behält seine bestehende Wirkung.

Ausgehend prüft LUKAS zuerst die Kontaktfreigabe oder einen einmaligen Auftrag aus dem privaten Dashboard-Chat einschließlich Sperrstatus und dann den tatsächlichen Aktivierungsstatus der Telnyx-Nummer. `POST /v2/texml/calls/{connection_id}` erhält `From`, `To` und inline `Texml`. Der Teilnehmerkontext ist HMAC-signiert und drei Minuten gültig; er überlebt einen Serverneustart. OpenAI-Webhook-Duplikate derselben `live_…`-Session-ID teilen sich während der Annahme dieselbe Arbeit und werden nach Erfolg im Prozess für zehn Minuten ignoriert. Die Webhook-Antwort bestätigt erst nach erfolgreicher Verarbeitung. Realtime-Ereignisse werden ignoriert, damit nicht versehentlich das falsche Protokoll gewählt wird. Die Deduplizierung ist pro Prozess; bei mehreren Replikas muss sie in einen gemeinsam genutzten Speicher umziehen.

Das geschützte `GET /api/lukas/telefon/telnyx` und die Telefonseite unterscheiden technische Einrichtung und Rufnummerfreigabe. Ein Startup-Check protokolliert den Providerstatus ohne Schlüssel oder signierte TeXML-Inhalte. `requirement-info-pending` ist keine aktive Rufnummer; Unterlagen müssen bei Telnyx eingereicht und bestätigt werden.

Prüfung: `node scripts/check-telnyx.mjs` im API-Server testet Signaturen über Formdaten, abgelaufene/manipulierte Daten, falsche Connections, signierte Anrufzuordnung, Webhook-Duplikate, blockierte Rufnummern und den echten API-Vertrag mit gemocktem Provider. Ein abschließender Live-Gesprächstest für beide Richtungen ist erst nach Rufnummerfreigabe möglich.

## GPT Live anschließen

Im OpenAI-Projekt muss der bestehende Webhook unter derselben URL das Ereignis `live.transport.incoming` abonnieren. `realtime.call.incoming` allein genügt nicht. Der Signaturschlüssel bleibt `OPENAI_WEBHOOK_SECRET`. Es wird keine Aufzeichnung aktiviert.

Der Server nimmt mit `POST /v1/live/sessions/{session_id}/accept` an und verbindet einen authentifizierten Sideband-WebSocket. Schlüssel und private Backend-Anweisungen bleiben serverseitig. `cedar` ist die Standardstimme, `marin` kann über `LUKAS_LIVE_VOICE` ausgewählt werden.

GPT Live übernimmt den Gesprächsfluss. Wissensfragen werden serverseitig über Lukas' bestehenden Modellrouter beantwortet. Telefonate erhalten ausdrücklich keine Werkzeuge; die bisherige Caller-ID-Abwaegung berechtigt weiterhin nicht zu Aktionen. Der authentifizierte Dashboard-Sprachkanal kann dagegen Lukas-Werkzeuge über dessen bestehende Freigabeprüfung nutzen.

Vor dem ersten produktiven Gespräch sind die Freischaltung von GPT Live im OpenAI-Projekt, der Live-Webhook und eine aktive Telnyx-Nummer zu prüfen. Automatisierte Tests verwenden lokale Provider-Attrappen und lösen keine echten Anrufe aus.

## Telefonietest bei pausierter Autonomie

`LUKAS_BACKGROUND_PAUSED=true` stoppt die selbst gestarteten Railway-Laeufe:
Autonomie, Moltbook, Selbstheilung, Gedächtnis-Konsolidierung und automatische
Reflexion. Telefonie und ausdrücklich angeforderte Chat-Antworten bleiben verfügbar.
Die Einstellung gilt über Neustarts hinweg; ein Deployment beendet auch vorherige
Prozesse. Für die Wiederaufnahme müssen zusätzlich gegebenenfalls gesetzte
`LUKAS_AUTONOMY_ENABLED=false` und `LUKAS_HEILUNG_ENABLED=false` zurückgesetzt werden.

Mit `LUKAS_TELEFON_DIAGNOSE=true` prüft der Server beim Start ausschließlich
Metadaten: OpenAI-Modellzugriff, verfügbare Ereignisse, Webhook-Abonnement sowie
Telnyx-Nummer, TeXML-Voice-URL und Outbound-Profil. Das erzeugt keine Sprachsitzung.
Ein positives Ergebnis bestätigt weder Guthaben noch die Audioverbindung.

Die separaten Python-Agenten auf dem VPS benötigen eine eigene Pause. Der durch
`LUKAS_PAUSE_VPS_BACKGROUND=true` freigeschaltete Inventarhelfer prüft zunächst nur
die vorhandenen Prozesse und Startmechanismen über den bestehenden SSH-Zugang;
`mode=inventory, paused=false` ist ausdrücklich keine Stoppbestätigung.
Trading und Datenbanken sind nicht Teil dieser Prüfung.

`LUKAS_TELEFON_WEBHOOK_REPAIR=true` ist ein bewusst aktivierter Einrichtungsschritt:
Er ergänzt nur `live.transport.incoming` an genau einem bereits vorhandenen
Webhook mit der erwarteten URL und erhält dessen sonstige Ereignisse. Danach
prüft er den gespeicherten Stand und sendet ein harmloses Testereignis zur
Signaturprüfung. Es entstehen keine Anrufe. Nach erfolgreicher Einrichtung den
Schalter wieder auf `false` setzen.

## GPT Live benötigt verschlüsseltes SIP-Audio

Das gemeinsame TeXML für eingehende und ausgehende Anrufe verwendet `;transport=tls;secure=srtp` im OpenAI-SIP-Ziel. TLS schützt die Signalisierung, SRTP die Audiospur. TLS allein führt bei der Live-Annahme zu HTTP 400: `Live SIP calls require SRTP.` Der signierte `X-Lukas-Context` bleibt nach den URI-Parametern erhalten.

Der Telnyx-Hinweis „This is an automated call generated on the Telnyx platform …“ ist davon unabhängig: Er gilt laut Telnyx auch für Paid-Konten. Dafür ist die Kontoverifizierung auf Verified beziehungsweise Level 2 maßgeblich; eine Einzahlung allein entfernt den Hinweis nicht.

Quellen: [Telnyx SIP-URI-Verschlüsselung](https://github.com/team-telnyx/telnyx-node/blob/b697a5ac3b86173a2ca2c837dd51ab7ce7c4db25/src/resources/calls/calls.ts), [Paid-Beschränkungen](https://developers.telnyx.com/docs/account-setup/levels-and-capabilities/paid).

## Aktueller Anrufstatus

Die Telefonübersicht zählt angenommene und verbundene Anrufe nur bei einer aktuell verwalteten SIP-Sitzung als laufend. Normales Auflegen, Zeitlimit und bestätigte serverseitige Beendigung speichern den Endstatus für eingehende und ausgehende Gespräche. Alte Einträge ohne aktuelle Sitzung erscheinen als „Aktueller Status nicht bestätigt“; das behauptet keine nachgewiesene Beendigung. Wähl- und Klingelversuche bleiben vor der SIP-Annahme höchstens zwei Minuten aktuell. Die ursprünglichen Datenbankmeldungen bleiben erhalten, sodass spätere Anbieter-Callbacks weiterhin verarbeitet werden können. Dieser Abgleich nutzt wie die Live-Sitzungsverwaltung eine API-Instanz.

## Neue Nummer direkt im privaten Chat anrufen

Eine neue, noch nicht gespeicherte Nummer lässt sich mit einem ausdrücklichen
Anrufauftrag in derselben Dashboard-Nachricht einmalig wählen, zum Beispiel:
„Ruf +4915112345678 wegen der Garten-Anzeige an und verhandle freundlich über den Preis.“
Die Nummer benötigt eine Ländervorwahl. Ein bloßes Erwähnen der Nummer erteilt
keinen Auftrag. Der Server bindet die einmalige Freigabe an genau diese Nummer;
ein Tool-Parameter kann sie nicht erzeugen. Sie wird vor dem Provideraufruf
verbraucht, damit wiederholte Tool-Aufrufe nicht mehrfach wählen.

Das legt keinen Kontakt an und erteilt keine dauerhafte Anruferlaubnis.
Unbekannte Gesprächspartner erhalten den öffentlichen Lukas ohne Werkzeuge.
Bestehende Kontaktsperren und deaktivierte Anruferlaubnisse bleiben wirksam.
Andere Kanäle und autonome Läufe erhalten diese einmalige Freigabe nicht.
Explizite Verkäufergespräche, Verhandlungen und kurze Tests benötigen keine
Dringlichkeit. Die Hintergrundpause bleibt davon unabhängig aktiv.

Externe Telefonate verwenden einen eigenen öffentlichen Prompt ohne Owner-Biografie,
Portfolio-Fakten oder Gedächtnisabfragen. Lukas richtet seine Vorstellung nach dem
Gesprächsauftrag und erwähnt seine KI-Natur nicht ungefragt; auf direkte Nachfrage
antwortet er wahrheitsgemäß. Ausdrücklich zur Weitergabe beauftragte Namen und
Herkunftsangaben (etwa „Ich komme von Kamil“) sind für das jeweilige Gespräch
freigegeben. Sonstige private Namen und interne Preisobergrenzen bleiben privat.
Der Chat gibt Gesprächsziel, Vorstellung, freigegebene Herkunftsangaben und Angebot als Anlass weiter. Eine
Preisabsage beendet nicht automatisch jede Verhandlung; ein ausdrücklicher Wunsch
nach keinen weiteren Verhandlungen oder Kontakten wird respektiert.

## Mithören und Hinweise während des Gesprächs

Das Dashboard holt mit Bearer-Authentifizierung ein einmaliges 30-Sekunden-Ticket
und empfängt beide G.711-Tonspuren über `/api/telefon/live-player` als WebSocket.
Der bisherige SSE-Endpunkt bleibt kompatibel. Die Zustimmung wird weiterhin beim
Verbinden und jede Sekunde geprüft. Stoppen beendet nur das Mithören.

Beim laufenden Anruf stehen Text-Hinweise und „Hinweis einsprechen“ zur Verfügung.
Die Mikrofonaufnahme (höchstens 20 Sekunden/4 MiB) wird transkribiert, anschließend
als vertraulicher Auftraggeberhinweis über die serverseitige Live-Steuerverbindung
übermittelt. Keine direkte Mikrofonübertragung zum Gesprächspartner. Das Mithören
wird während der Aufnahme stummgeschaltet; bei einer iOS-Audiounterbrechung muss
es erneut gestartet werden. Hinweise während des Klingelns werden in dieser
Serverinstanz höchstens zwei Minuten bis zum Verbindungsaufbau vorgemerkt.
Ein Neustart verwirft noch nicht übermittelte Hinweise.

`telefon_hinweis` ergänzt im privaten Chat einen zuvor gestarteten Anruf;
`telefon_status` liefert dafür die numerische `anruf_id`. Text-Chats bleiben an
ihren jeweiligen Anruf gebunden. Die private Dashboard-Sprachsitzung kann einen
konkret ausgewählten laufenden Anruf ebenfalls adressieren.

Bei einer erkannten Verabschiedung wartet die SIP-Steuerung fünf Sekunden nach
dem letzten Sprachtranskript. Weitere Sprache des Gesprächspartners oder ein
Auftraggeberhinweis bricht den Timer ab. GPT Live liefert keine autoritativen
Turn-Ende-Ereignisse: Transkriptverzögerungen beeinflussen den Zeitpunkt.
Eindeutige Mailboxansagen werden anhand mehrteiliger Phrasen in den ersten
60 Sekunden erkannt und das Gespräch beendet; bloße Erwähnungen einer Mailbox
reichen nicht. Ungewöhnliche Ansagen können unerkannt bleiben. Das Ergebnis
erscheint beim Anruf. Beendigung nutzt die bestehende SIP-Schließung mit Retry.

Ohne abweichenden Gesprächsauftrag lautet die Vorstellung „Hallo, hier ist Lukas, ein Assistent“. Der Zusatz „KI“ wird bei der Vorstellung weggelassen; direkte Fragen zur KI-Natur werden wahrheitsgemäß beantwortet.

Bei eingehenden Anrufen fremder oder unterdrückter Nummern gilt die Firmenbegrüßung „Hallo, hier ist Lukas, der KI-Assistent von <Firma aus dem Profil>. Wie kann ich Ihnen helfen?“. Eine Aussprachehilfe für den Firmennamen gehört ins Firmenwissen (Bereich Telefon).
