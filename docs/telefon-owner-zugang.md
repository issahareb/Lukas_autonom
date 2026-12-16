# Owner-Zugang am Telefon

Der private Dashboard-Zugang und öffentliche Telefonate bleiben getrennt.
Ein ausdrücklich konfigurierter Owner-Kontakt kann im eingehenden Telefonat
das Lukas-Backend mit den vorhandenen Werkzeugen verwenden, beispielsweise
`github_read_path` für den eigenen Code in `Lukas_autonom`.

## Konfiguration

1. `LUKAS_TELEFON_OWNER_CONTACT_LOOKUP` dient ausschließlich einer lesenden
   Diagnose: exakt nach dem gespeicherten Kontaktnamen suchen, Mehrdeutigkeiten
   ablehnen und nur Kontakt-ID, Stufe und Konfigurationsstatus protokollieren.
   Diese Variable allein vergibt keine Werkzeugrechte.
2. Die bestätigte ID in `LUKAS_TELEFON_OWNER_CONTACT_ID` konfigurieren.
   Der Kontakt muss im Dashboard auf `privat` stehen.
3. Die Annahme prüft den signierten eingehenden Telefonkontext, die exakte
   Nummernzuordnung zum Kontakt und dessen ID. Öffentliche, gesperrte,
   ausgehende und nicht zugeordnete Anrufe erhalten keine Owner-Werkzeuge.
   Der Live-Manager prüft die interne Freigabe und die konfigurierte ID erneut.

`LUKAS_TELEFON_STRENG=true` verhindert die Freigabe für eingehende Anrufe.
Die bestehende Owner-Entscheidung lässt diesen Schalter standardmäßig aus:
Provider-Signaturen sichern die Zustellung, authentifizieren aber nicht die
Person hinter einer Rufnummer. Der Zugang beruht weiterhin auf der vom Owner
gewählten Rufnummernzuordnung. Namen aus SIP-Headern oder Gesprächsaussagen
können keine Rechte vergeben. Änderungen der Nummer des konfigurierten
Kontakts sind deshalb Änderungen an dieser Zugangsregel.

Die vorhandene Werkzeug-Policy bleibt wirksam. Das Freischalten der
Telefonwerkzeuge startet keine Hintergrundläufe und ändert keine
Autonomiepause. Konkrete Aufgaben werden an das Backend delegiert; Ergebnisse
werden erst nach dem Werkzeugergebnis bestätigt.

## Gesprächsstart und Prüfung

Der private Systemkontext wird erst bei einer Backend-Aufgabe geladen und
blockiert die Annahme nicht. Die Begrüßung wird einmal auf Deutsch mit
ausdrücklichem Sofortstart angefordert. Bereits begonnene Sprache verhindert
eine zweite, unterbrechende Begrüßung.

Die Logs unterscheiden gesendete Begrüßung, zugehörige Provider-Bestätigung
und erste Audio-/Text-Ereignisse. Sie enthalten keine Gesprächsinhalte.
Eine Bestätigung beweist noch keine hörbare Ausgabe auf dem Telefon.
Die Startdiagnose prüft zusätzlich lesend, ob der konfigurierte GitHub-Zugang
eine echte Quelldatei vom laufenden Branch lesen kann.

## Firmenwissen und Rufnummernformate

Der eingehende Sprachkontext enthält das als öffentlich markierte Firmenwissen
(Einstellungen → Firmenwissen) und den festen Urheberhinweis. Öffentliche Firmendaten erfordern keine
Owner-Freigabe; private Erinnerungen bleiben getrennt. Die Rufnummernverarbeitung
vereinheitlicht deutsche Inlandsnummern mit +49 und 0049. Bestehende Kontakte
werden dabei nicht automatisch migriert oder freigeschaltet. Im Dashboard müssen
aktuelle Nummer, private Kontaktstufe und konfigurierte Owner-ID zusammenpassen.

Ein privater Kontakt und die Owner-ID sind getrennte Einstellungen. Ein anderer
Kontakt mit ähnlichem Namen oder eine mündliche Identitätsbehauptung reicht nicht.

## Aktuelle Website-Kennzahlen

`lese_website_kennzahlen` steht im privaten Chat und im serverseitig bestätigten
Owner-Telefonat über denselben Agentenpfad zur Verfügung. Die Werkzeugauswahl
erkennt Aufrufzahlen, Seitenaufrufe, Besucherzahlen, Scrolltiefe, Verweildauer und
Analytics. Andere Formulierungen können das Werkzeug über Discovery laden.

Unterstützt sind die Domains aus `LUKAS_WEBSITES` (eigene Messung) und
`LUKAS_WEBSITES_EXTERN` (fremde Auswertung, nur lesend). Der Standard sind die
letzten sieben Tage bis zum Abruf. Eigene Seiten unterstützen 1, 7, 30 und 90 Tage,
externe 7, 30, 90 und 180 Tage. Ein Tag bezeichnet ein rollendes
24-Stunden-Fenster, keinen exakten Kalendertag. Ausgabe mit Abrufzeit und Zeitraum;
Seitenaufrufe, Sitzungen und gespeicherte Buchungen bleiben getrennte Kennzahlen.

Eigene Seiten verwenden dieselbe aggregierte SQL-Zusammenfassung wie das
Dashboard. Externe Seiten verwenden denselben validierten Abruf mit festem Ziel und
serverseitigem Lesetoken wie der Dashboard-Proxy. Fehler und unvollständige
Antworten werden nicht als Nullstand dargestellt. Öffentliche Anrufer erhalten
keine privaten Werkzeugrechte.

`check-website-kennzahlen.mjs` prüft Auswahl, Discovery, Zeiträume, frische Abrufe,
Nullwerte/Fehler und die Trennung von Buchungen und Formularsitzungen.
Der Integrationslauf führt zusätzlich die echte PostgreSQL-Abfrage mit
zurückgerollten Testereignissen aus. Die SIP-Regression prüft die Weitergabe der
Website-Frage an das gemeinsame Backend für Owner- und gesperrte Sitzungen.
Modell und SIP-Anbieter sind dabei simuliert; das ersetzt keinen echten Anruf.

## Vollständiger Chat-Werkzeugumfang für eingehende Owner-Anrufe

Der Owner-Pfad verwendet den regulären `runLukasTurn` ohne Werkzeug- oder
Systemprompt-Ersatz. Aufgabe, private Erinnerungen, Promptmodule, Modellrouting,
Discovery und Werkzeug-Policy werden pro Zug wie für eine Dashboard-Aufgabe
aufgebaut. Es gibt keine Telefon-Positivliste einzelner Fähigkeiten. Die
Freischaltung erfordert zusätzlich im Live-Manager eine eingehende Richtung;
ausgehende Gespräche bekommen auch mit einer passenden Kontakt-ID keine Rechte.

Beim ersten delegierten Auftrag wird eine private Dashboard-Unterhaltung
angelegt. Owner-Aufträge, vollständige Antworten und begrenzte Werkzeugbelege
werden dort gespeichert. Dieselbe positive Unterhaltungs-ID trägt Freigaben,
Codevorschläge, Browser-/Code-Sitzungen und das dauerhafte Arbeitsjournal.
Ausdrückliche neue Anrufziele nutzen denselben einmaligen, zielgebundenen
Freigabeparser wie der Dashboard-Chat. Nur die aktuellen transkribierten
Owner-Worte erteilen diese Freigabe, keine Archive oder Modell-Metadaten.

Bereits gestartete Owner-Aufträge laufen mit dem regulären Arbeitsbudget auch
nach einem Gesprächsende weiter; der bisherige Telefon-Timeout von zwei Minuten
gilt für diese Aufträge nicht. Ergebnisse erscheinen im Dashboard, nach dem
Auflegen erfolgt keine Audioausgabe. Noch nicht gestartete wartende Aufträge
werden beim Gesprächsende verworfen. Ein explizites „Stopp“ während des Anrufs
oder der Stopp-Knopf derselben Dashboard-Unterhaltung beendet weitere Arbeit;
bereits begonnene externe Effekte lassen sich damit nicht rückgängig machen.
Bei Serverneustart werden die laufenden Aufträge abgebrochen und vorhandene
Journalbelege können über „weiter“ im Dashboard geprüft und wiederaufgenommen
werden. Es gibt keine automatische Wiederholung unklarer Schreibaktionen.

Kontrollierte Tests vergleichen 16 Aufgabenfamilien mit dem tatsächlichen
Dashboard- und Owner-Backend samt kanonischem Werkzeugkatalog. Weitere Tests
prüfen Themenwechsel, Discovery, parallele Leseaufrufe, persönliche Freigaben,
Persistenz vor Ausführung, Stopp, Auflegen und fehlgeschlagene Speicherung.
Der PostgreSQL-Integrationslauf prüft echte Dashboard-Nachrichten, Werkzeugbelege
und unterhaltungsgebundene Freigaben. Modell-, Telefon- und andere externe
Wirkungen werden dabei simuliert; ein echter Anruf ist eine separate Abnahme.
