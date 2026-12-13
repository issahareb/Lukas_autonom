# L.U.K.A.S. im Team

## Anmeldung und Rollen

Öffne die Adresse deiner Organisation im Browser. Bei Entra wähle die Microsoft-Anmeldung und führe die vom Unternehmen vorgegebene MFA durch. Bei einer persönlichen Einladung gib den Einmalcode innerhalb von 24 Stunden ein. Er wird sofort verbraucht. Nach zwölf Stunden oder einer Abmeldung brauchst du im Codemodus eine neue Einladung. Leite den Code nie weiter und füge ihn nicht in einen Chat ein.

Die Geschäftsführung verwaltet Agenten, Personen und Dokumente. Ein Administrator hat nur die ausdrücklich zugewiesenen Agenten und die für seine Rolle oder seine Person freigegebenen Dokumente. Der Owner sieht alle Teamdokumente, Nutzungsbelege und Auditereignisse. Chatverläufe, Auftragsinhalte und Screenshots sind in der Oberfläche persönlich. Für vertrauliche Notizen, die selbst der Owner nicht sehen darf, ist der gemeinsame Markdown-Bereich ungeeignet.

## Erste Aufgabe

1. Wähle **Agenten** und **Company Brain**. Prüfe unter **Wissen**, ob ein freigegebenes Dokument sichtbar ist.
2. Wähle ein freigegebenes Modell oder die automatische Auswahl. Für vertrauliche lokale Inhalte muss der Betreiber den gesamten Workspace auf lokale Modelle begrenzen. Ein Modellwechsel löscht den Verlauf nicht.
3. Frage nach einer konkreten Aussage im Dokument und bitte um die Quellen-ID. Klicke **Agent starten**. Mit **Stopp** brichst du die laufende Webanfrage ab. Bereits verbrauchte Tokens werden nicht zurückerstattet.
4. Vergleiche die Aussage mit dem über **Markdown** heruntergeladenen Original. Im Cockpit stehen Agent, Aufrufe und Verbrauch. Ein abgeschlossener Auftrag belegt die Ausführung. Fakten, insbesondere Zahlen und Fristen, immer anhand des Originals prüfen.
5. Für einen arbeitsteiligen Auftrag braucht die Person sowohl den Orchestrator als auch den gewünschten Fachagenten. Nenne Ziel und Fachgebiet. Prüfe anschließend die einzelnen Modell- und Werkzeugaufrufe.

## Team und Wissen

- Unter **Team** Namen, Rolle, Agenten und optional E-Mail-Adresse eintragen. Im SSO-Modus zusätzlich die vom Administrator bestätigte Entra-Objekt-ID eintragen. Die Zuordnung besonders sorgfältig prüfen.
- Bei Einladungen ohne E-Mail den angezeigten Einmalcode sicher übergeben. Im SSO-Modus wird kein Code benötigt. Der Status accepted belegt die Annahme durch den Versanddienst. Bei uncertain zuerst beim Anbieter prüfen. Eine erneute Einladung beendet bestehende Sitzungen und ersetzt den alten Code.
- Für Slack die Mitglieds-ID des freigegebenen Workspace speichern. Vor einem Entzug **Aktiv** abwählen und die Rechte speichern. Bei späterer Reaktivierung wird im Codemodus ein neuer Code benötigt.
- Unter **Wissen** die erlaubten Rollen oder Personen und die für die Suche zugelassenen Agenten auswählen. Dann Markdown importieren. Auch Personen mit Leserecht können nur über ausgewählte Agenten suchen. Der direkte Download bleibt für leseberechtigte Personen möglich. Der Browser verwendet den Dateinamen als Quellschlüssel. Gleiche Dateinamen aktualisieren dasselbe Dokument. Für Verzeichnisstrukturen den Betreiber um einen Vault-Import bitten. Änderungen an Inhalt oder Rechten erhöhen die Version. Löschen entfernt die zugehörigen Textabschnitte.
- **Achtung** Änderungen an Personenrechten, Profilen oder Dokumenten machen alte Kontexte ungültig. Für betroffene Personen entfernt L.U.K.A.S. alle Chatverläufe, Ergebnisse und Screenshots und bricht offene Aufträge ab. Bei Dokumentänderungen betrifft dies die bisher leseberechtigten Personen. Vor Änderungen benötigte Ergebnisse sichern.
- Unter **Cockpit → Agent konfigurieren** Zusatzanweisungen, Modellliste, Runden und Automationsrecht festlegen. Eine geprüfte SKILL.md kann als Text eingefügt werden. Zugelassen sind ausschließlich die YAML-Felder name und description sowie eigenständiger Anleitungstext. Skripte und Ressourcen manuell auf Kompatibilität prüfen. Die Oberfläche gewährt keine neuen Werkzeuge durch Skill-Inhalte.

## Persönliche Dateien und Gedächtnis

Unter **Cockpit → Persönliche Dateien und Gedächtnis** legst du Texte mit einem eigenen Pfad ab. Eine neue Datei ist zunächst für keinen Agenten sichtbar. Wähle die erlaubten Agenten bewusst. Treffer können an das ausgewählte Modell gelangen. Bei einer Änderung an bereits freigegebenen Dateien werden auch deine bisherigen Ergebnisse, Screenshots und Verläufe entfernt und offene Aufträge abgebrochen. Sichere benötigte Ergebnisse zuerst. Bei konkurrierenden Änderungen öffne die aktuelle Datei erneut, bevor du speicherst. Das Limit beträgt 200 Dateien, 512 KiB pro Datei und 10 MiB zusammen.

Unter **Quellenbelege** zeigen Auftragskennung, Agent, Quelle und Version die tatsächlich abgerufenen Treffer. Vergleiche die Version mit dem Dokument. Ein Treffer ist kein Beweis, dass alle Behauptungen einer Antwort stimmen.

## Aufträge und Kanäle

Schreibe den Auftrag im Chat und wähle im Cockpit den Start, die Frist, Wiederholung, Priorität und gegebenenfalls einen Vorgänger. Lasse den Start leer für sofortige Ausführung. Der Erfolgsbeleg kann eine Antwort, ein Suchtreffer oder ein Screenshot sein. Wähle **Jeden Start persönlich bestätigen**, wenn ein Auftrag zunächst warten soll. Bestätige im Cockpit. Du kannst offene Aufträge pausieren und fortsetzen. Bereits laufende Aufträge lassen sich abbrechen. Ein Folgetermin entsteht erst nach Erfolg. Die Intervalle laufen ab Abschluss, unabhängig von Sommerzeit.

Bei **Ausgang unklar** vor einem erneuten Auftrag das Zielsystem prüfen lassen. Eine Startbestätigung autorisiert keine externen Schreibvorgänge. Bei **Blockiert** den fehlenden Beleg bzw. Vorgänger prüfen.

- **Slack** verwendet `/lukas help` oder `/lukas knowledge <Frage>`. Antworten sind für den Aufrufer vorgesehen. Bei fehlender Verbindung den Auftrag in der Weboberfläche stellen.
- **Teams** ist für persönlichen Bot-Chat mit `knowledge <Frage>` vorgesehen. Vor Betrieb muss die IT den eigenen Tenant testen.
- **E-Mail** durchsucht das explizit delegierte Postfach. Der optionale Monitor beginnt ab der Einrichtung. Für persönlich zugeordnete Postfächer mit Schreibfreigabe kannst du Betreff und Text im Cockpit prüfen und einen Entwurf ohne Empfänger speichern. Es erfolgt kein Versand. Bei unklarer Rückmeldung den Ordner kontrollieren.
- **Projektmanagement und Meetings** lesen die konfigurierten ClickUp-Listen bzw. freigegebenen Fathom-IDs auf Anfrage. Bei fehlenden Ergebnissen Umfang und Verbindung prüfen.
- **Computer** öffnet eine freigegebene öffentliche HTTPS-Adresse. Screenshots stehen im Cockpit. Ein ausdrücklich freigegebenes Formular zeigt dort Zweck, Ziel und Felder. Prüfe jede Angabe vor dem einmaligen Absenden. Bei unklarem Ausgang prüfe das Zielsystem und informiere die IT. Keine Passwörter, Kontoregistrierungen, Zahlungen oder rechtlichen Erklärungen eingeben.
- **Mobil** nutzt du dieselbe Adresse und die Navigation am unteren Rand. Fehlende Funktionen können auf Rechte oder noch ausstehende Integrationen zurückgehen.

## Rundgang zur Abnahme

Mit zwei persönlich berechtigten Testpersonen zunächst nur einer Person Dokumentzugriff geben. Dieselbe Datei mit beiden Konten suchen und den Download prüfen. Danach den Orchestrator mit einer Quellenfrage beauftragen und die Nachweise abgleichen. Eine Aufgabe mit Freigabe und einen abhängigen Folgeauftrag erstellen. Nach dem Export der Belege eine Person sperren und den Zugriff über ihren noch geöffneten Browser sowie den echten freigegebenen Chatkanal erneut prüfen. Keine echten Kontoänderungen bei Dritten vornehmen. Nur nach Zustimmung aufzeichnen.

## Testzugänge und Gruppen

Beim Einladen unter **Team** kann die Geschäftsführung im Codemodus einen persönlichen, wiederverwendbaren 48-Stunden-Testschlüssel für einen Mitarbeiter ohne E-Mail-Versand erstellen. Die Laufzeit beginnt bei der ersten Aktivierung und endet spätestens mit dem Workspace. Erneutes Anmelden verlängert sie nicht. Die Sitzung läuft weiterhin nach zwölf Stunden ab. Testzugänge nach Verwendung deaktivieren. Ablauf ist keine Datenlöschung.

Unter **Cockpit → Agenten-Gruppenchat** zwei bis vier Wissensrollen in der gewünschten Reihenfolge wählen. Alle Rollen müssen für dasselbe Modell freigegeben sein. Die letzte Rolle fasst zusammen. Jede Runde startet ohne Einzelgespräche, jede Antwort belastet das Tageskontingent. Nur gemeinsam zugelassene Dokumente und Dateien werden durchsucht. Geteilte Beiträge können von allen gewählten Rollen verarbeitet werden.

## Wartung

Unter **Cockpit → System & Wartung** prüft die Geschäftsführung die Datenbank, die Warteschlange und die eingerichteten Verbindungen. Die Schnellprüfung braucht kein Modell. Für eine ausführlichere Erklärung steht bei lokaler Konfiguration die Schaltfläche **Mit lokaler KI erklären** bereit. Niemals Schlüssel eingeben. Die Antwort kann Fehler enthalten. Den jeweiligen Messwert und den Zeitpunkt kontrollieren.

Bei einer Störung zuerst die Konfiguration, dann die einzelnen Prüfungen ansehen. **Zugriff prüfen** zeigt für eine konkrete Person und eine Rolle die Freigabe und bis zu 100 gemeinsame Dokumenttitel. Persönliche Dateiinhalte und Anmeldedaten bleiben ausgeblendet. In **Verbrauch & Monatslimits** kannst du neue Modellaufrufe pausieren. Vor jeder Änderung die angezeigte Wirkung prüfen und erst danach freigeben. Eine Freigabe gilt fünf Minuten und nur in dieser Sitzung. Sicherungsaufträge und die Grenzen der Wiederherstellung sind in [Wartung](WARTUNG.md) beschrieben.
