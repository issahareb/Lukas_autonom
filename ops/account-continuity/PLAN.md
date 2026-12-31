# Ablauf und Rückweg für den Betreiberwechsel

Plan für einen getrennt freizugebenden Wartungstermin. Keine Befehle dieses
Dokuments werden bei Installation oder Deployment ausgeführt. Die Identitätsänderung
ist bewusst kein öffentlich erreichbarer Endpunkt. Ohne die folgenden Nachweise
endet der Vorgang vor der ersten Änderung.

## 1. Ausgangslage festhalten

1. Offene Railway-Änderungen einfrieren und mit allen Beteiligten koordinieren.
   Keine gemeinsame Freigabe und kein beiläufiges Deployment. Den aktiven und
   vorgemerkten Wert von `LUKAS_CLOUD_OWNERS` im Betreiberzugang vergleichen.
   Der Name einer Variablen beweist ihren Inhalt nicht. Unbeteiligte Betreiber
   unverändert lassen. Ist die alte Adresse schon nicht mehr aktiv, stoppen.
2. Bestehende, bereits angemeldete Cloud-Sitzung erhalten. Bei
   `GET /api/cloud/account` privat die UUID und `owner=true` kontrollieren.
   Die Zuordnung der alten E-Mail-Identität exakt zu dieser UUID unabhängig
   bestätigen. Fehlt die Sitzung, zuerst den vorhandenen Eintrag geschützt
   nachweisen. Kein probeweiser Login mit unbekannter Adresse, kein Gastkonto.
   Ohne Cloud-Identität gibt es keine zu erhaltende Cloud-UUID. Dann die
   persönliche Instanz weiter nutzen und einen getrennten Erstzugang planen.
3. Separat den Zugriff auf die persönliche Instanz mit deren Betreiberverfahren
   bestätigen. Keine Ableitung aus Kontaktadresse, Name, E-Mail-Domain oder
   Cloud-Rolle. Pro Dienst tatsächlichen DB-Endpunkt, Datenbanknamen, Schema,
   Volume, Deployment, Versionsstand und externe Speicher im geschützten
   Betriebsprotokoll erfassen. Bei Proxy-Verbindungen Host **und** Port
   abgleichen. Eine gleichnamige Datenbank im Projekt ist kein Nachweis.
4. Eine private, zufällige Vorgangs-ID mit erwarteter UUID, Dienstbindung,
   Vorzustand, freigegebenen Änderungen, Sicherungsreferenzen und Phasen
   dauerhaft außerhalb des öffentlichen Repositorys führen. Manipulationsschutz,
   Zugriff und Aufbewahrung festlegen. Pro UUID nur ein Vorgang. Keine Tokens,
   OTPs, Schlüssel, Dialoge oder Klartextadressen in Logs.

## 2. Sicherung vor Änderungen

- Erst nach Freigabe der Kosten und Eingriffe Arbeit beenden lassen, Schreibzugriffe,
  zeitgesteuerte Aktionen und Sign-ins kontrolliert pausieren. Not-Stopp allein
  garantiert keine Schreibruhe. Keine Jobs neu ausführen. Offene Aktionen mit
  unklarem Ausgang, Geräte, Rechner, lokale Entwürfe und noch nicht synchronisierte
  Dateien prüfen. Checkpoint und Dateiinventar des zugehörigen Rechners separat
  sichern. Ein Datenbankeintrag über einen Checkpoint enthält dessen Daten nicht.
- Beide bestätigten Datenbank-Volumes am Ursprungsort sichern. Auch bei einer
  gemeinsamen Datenbank anderer Anwendungen keine vollständige Kopie in die
  Cloud, CI oder ins Repository übertragen. Freigegebenen Sicherungsbereich und
  Zugriffsrechte vorab klären. Ist keine zulässige Isolation möglich, stoppen.
  Den Abschluss, Zeitpunkt, Umfang, Aufbewahrung bis nach Abnahme und unabhängigen
  Zugriff auf die zur Entschlüsselung nötigen Schlüssel dokumentieren. Keine
  Rotation während des Wechsels. Externe Browserprofile getrennt belassen.
- Vor der ersten Mutation Wiederherstellung in zwei isolierten, zugriffsbeschränkten
  Zielen freigeben lassen. Niemals über Produktion wiederherstellen. Keine
  Verbindung zur App, zum Netzwerk oder zu Fremdsystemen. Fremdschemas nicht für
  die Übernahme öffnen. Schema, Constraints, Sequenzen, große Dateien, notwendige
  Schlüssel und Referenzen prüfen. Im geschützten Bereich einen unabhängigen
  Vergleich mit dem quieszierten Original durchführen. Das Inventar aus dem
  [Handbuch](README.md) auf den isolierten Kopien erzeugen und unveränderbar sichern.
  Eine Backup-ID allein ist kein Wiederherstellungsnachweis.
- Einladungen, Push, Mail, Werkzeuge, Aufträge, Zahlungen und Modellausführung
  bleiben bei der Wiederherstellung deaktiviert. Bei nicht auflösbaren Abweichungen,
  abgelaufenen Sicherungen oder neuen Schreibvorgängen vor dem Schnitt anhalten.

## 3. Entscheidung vor dem Verknüpfen

| Nachgewiesener Zustand | Entscheidung |
| --- | --- |
| Alte verifizierte Identität fehlt, stimmt nicht mit der erwarteten UUID überein oder Konto ist nur Gast | Stopp. Kein Konto anlegen, keine Identität verschieben. |
| Neue Identität gehört einer anderen UUID oder die Adresse taucht als Kontakt eines anderen Kontos auf | Stopp, auch bei scheinbar leerem Ziel. Getrennte Eigentumsnachweise und konfliktfreier Einzelplan erforderlich. |
| Neue Adresse ist nur im Kontaktfeld oder nur bei einem ungeprüften Anbieter hinterlegt | Stopp. Keine Ableitung aus einem Kontaktfeld. |
| Beide geprüften E-Mail-Identitäten gehören bereits derselben UUID | Keine zweite Bindung. Alle weiteren Prüfungen bleiben erforderlich. |
| Neue Adresse frei und alter Zugang bestätigt | Erst nach den nachfolgenden Identitätsnachweisen genau eine zusätzliche Bindung vorbereiten. |

Die bestehende Anmeldung kann in `Identity.attach` ein Konto anlegen. Die
Gastübernahme `carry` verschiebt nur ausgewählte Datensätze und löscht das
Quellkonto. Beide Verfahren sind als Migrationspfad ausgeschlossen.

## 4. Verifizierte zusätzliche Bindung unter unveränderter Betreiberliste

1. Beide Postfächer durch getrennte frische, einmalige Nachweise im gesicherten
   Betreiberverfahren verifizieren. Zweck „zusätzliche Anmeldeadresse“,
   Vorgangs-ID, Quell-UUID, beide Zielbindungen, Server, kurze Gültigkeit und
   Versuchslimit binden. Alte Sitzung erneut bestätigen. Keine Codes im Chat,
   keine normale Anmeldung zum Testen der neuen Adresse, keine Verwendung
   generischer Anmeldecodes für eine andere Aktion. Ohne dieses Verfahren
   keine Schreibfreigabe. Das Inventar verifiziert kein Postfach.
2. Im Wartungsfenster ausschließlich im Cloud-Schema arbeiten. Transaktion mit
   kurzen Zeitlimits und festem Suchpfad. Vor der ersten Datenabfrage beide
   Schlüssel `email:<normalisierte Adresse>` in derselben sortierten Reihenfolge
   und mit derselben Transaktionssperre wie `Identity.attach` reservieren
   (`pg_advisory_xact_lock(hashtextextended($1,0))`). Parallel laufende
   Anmelde-, Ticket- und Provider-Verknüpfungen ausschließen. Konto, relevante
   Identitäten und Vorgang sperren, danach Zustand und Nachweise aus Schritt 3
   vollständig erneut prüfen. Keine offene Gastübernahme, keine veralteten
   Freigaben. Unklare Sitzungen oder andere Provider erfordern Zuordnungsprüfung.
3. Abstrakter Transaktionsablauf für die spätere Implementierung, kein SQL-Skript.

   ```text
   Sperren -> exakten Vorzustand, Nachweise, Backup und Freigabe prüfen
   abgeschlossene Vorgangs-ID -> erwarteten Nachzustand prüfen, nichts wiederholen
   andere Bindung oder unerwartete Änderung -> ROLLBACK / HOLD
   freie Adresse -> genau eine identities-Zeile (email, neues Subject, bestehende UUID)
   gleiche UUID -> keine neue Zeile, vorhandene Bindung als vorbestehend markieren
   alte und neue Bindung auf derselben UUID nachweisen
   Nachweise einmalig verbrauchen und Bindungsbeleg atomar mit der Änderung speichern
   COMMIT -> Nachzustand über neue Leseverbindung prüfen
   ```

   Nur parameterisierte Anweisungen. Konflikte niemals mit Überschreiben oder
   ungeprüftem Ignorieren behandeln. Keine Updates an Kontoschlüssel, Profil,
   Wissen, Sign-in-Subjects anderer Anbieter, Zustimmungen oder Berechtigungen.
   Bei unklarem Commit-Ergebnis den dauerhaften Beleg und DB-Zustand lesen.
   Kein automatischer zweiter Versuch. Rollback vor Commit verbraucht keine
   erfolgreiche Freigabe, fehlgeschlagene Nachweisversuche bleiben gezählt.
4. Erst **nach** nachgewiesener Bindung mit der neuen E-Mail in einer
   unabhängigen Sitzung anmelden. Alte Sitzung erhalten. UUID und Betreiberstatus
   vergleichen, den geschützten Zugriff ohne Einladungen zu erstellen bestätigen.
   Keine fremden Einträge anzeigen. Bei jeder Abweichung stoppen.

## 5. Persönliches Wissen erhalten

Zuerst den unveränderten Zugriff auf die persönliche Instanz sicherstellen.
Die Adressänderung verleiht dem Cloud-Dienst keinen Zugang zu privaten Daten.
Bis eine tatsächlich geprüfte Übernahme existiert, bleibt die persönliche
Instanz maßgeblich. Eine reine Cloud-Anmeldung erfüllt das Ziel noch nicht.

- Nachweis der Herkunft pro Datensatz und Abhängigkeit. Aus persönlichen
  Unterhaltungen können fremde Inhalte oder Unternehmensdaten stammen.
  Unklare, gemischte, betriebliche, geteilte und fremde Einträge einschließlich
  abgeleiteter Erinnerungen ausschließen und im Original erhalten. Keine Auswahl
  nur über ein Tabellenpräfix. Keine Identitätsableitung aus Nachrichtentext.
- Eine spätere Übernahme braucht eine getrennte, explizit genehmigte Positivliste
  mit Quellenkennung, Tabelle, Primärschlüssel, Revision, geschütztem Fingerabdruck,
  Ziel-UUID, Ziel-ID und dem Nachweis der Zugehörigkeit. Quelle nie löschen.
  Erst Eltern, dann Kinder abbilden. Bei gleichem Schlüssel und Fingerabdruck
  bestehende Zuordnung prüfen und wiederverwenden. Bei geänderter Quelle, einem
  Zielkonflikt oder fehlendem Elternobjekt anhalten. Fremdschlüssel und implizite
  JSON-Verweise auf die zugeordnete Ziel-ID prüfen. Kein unkontrolliertes Upsert.
- Profileinstellungen feldweise vergleichen. Veraltete oder ersetzte Erinnerungen
  und Belege nicht zu neuen Tatsachen machen. Vertraulichkeit, Lesestand,
  Herkunft, Gültigkeit und Markierung von Fremdinhalten auch bei Anhängen,
  Zusammenfassungen und Skill-Quellen erhalten. Bei fehlender Entsprechung
  bleibt der Datensatz am Ursprungsort. Keine Vereinfachung auf `cloud.facts`.
- Gespräche vor Nachrichten, Dateien nach Nachrichten, dabei ausstehende Uploads
  separat sichern. Byteanzahl und Inhaltsprüfsumme jedes Anhangs nach Dekodierung
  vergleichen. Bei Videos nur lückenlos geordnete Teile ab Null zusammensetzen.
  Aktive Ziele, Skills, veröffentlichte Links, Freigaben, Geräte, Schlüssel,
  Rechner, Abonnements und Zahlungsdaten nicht duplizieren oder reaktivieren.
  Für externe Projekte separat nachweisen, dass dieselbe Ressource weiter besteht.
- Wenn ein erforderlicher Bestandteil nur im persönlichen System abgebildet ist,
  Freigabe zur Ablösung sperren. Entweder eine gesondert geprüfte private
  Anbindung mit benutzergebundener Leseberechtigung oder eine verlustfreie
  Schemaerweiterung entwickeln. Niemals den globalen Betreiber-Token an ein
  Cloud-Konto weitergeben. Keine automatische Wissensübertragung in diesem Entwurf.

## 6. Betreiberliste und Abschluss

1. Erst bei bestätigter Identität, vollständiger Wissensabnahme und freigegebenem
   Deployment den **vorgemerkten** Einzelwechsel ersetzen. Den aktiven Bestand
   inklusive alter Adresse bewahren und die verifizierte neue Adresse ergänzen.
   Die Liste ist kommasepariert. Vorgemerktes Diff erneut lesen. Nur die
   gewünschte Variable am Cloud-Dienst, sonst abbrechen. Keine andere
   Änderung anwenden oder verwerfen. Store-Modus und Preise unverändert lassen.
2. Zwischenstand kontrollieren. Neue Anmeldung muss dieselbe UUID und
   `owner=true` ergeben. Der Zugriff auf alte Gespräche, Dateien, Ziele,
   Lernstand und Projekte ist gesondert nachzuweisen. Inventar unter stabilen
   Bedingungen mit `linked` vergleichen. Kontaktdaten erst nach Prüfung
   separat ändern. Keine Newsletter- oder sonstigen Einwilligungen übertragen.
3. **Wichtig:** `Invites.isOwner` prüft alle verifizierten E-Mail-Identitäten
   eines Kontos. Solange die alte Anmeldung auf dieselbe UUID führt, gewährt
   auch sie weiterhin Betreiberrechte. Allein eine Änderung der Liste reicht
   nicht. Eine alte Google-/Apple-/X-Bindung oder eine offene Sitzung kann den
   Zugriff aufrechterhalten. Die Anmeldung kann verifizierte Provider-Adressen
   erneut als E-Mail-Identität hinterlegen.
4. Erst nach dokumentierter Abnahme und separater Freigabe zur Stilllegung:
   Den neuen Betreiber als dauerhaften Eintrag sicherstellen. Die alte Adresse
   aus der Liste entfernen, alle anderen beibehalten. Vor Freigabe von Logins
   im Wartungsfenster die alte E-Mail-Bindung und eindeutig zugeordnete alte
   Provider-Zugänge kontrolliert stilllegen und Wiederverknüpfung verhindern.
   Bei ungeklärtem Provider oder fehlendem Sperrmechanismus nicht fortfahren.
   Veraltete Tickets, Codes, Sitzungen und Gerätezugriffe behandeln.
   Sitzungen haben keine Anbieterkennung. Nach bestätigtem neuen Zugriff
   kontrolliert alle Sitzungen **dieser UUID** widerrufen und neu anmelden.
   Eine Sperre darf auch durch OAuth oder eine automatische Neuanlage nicht
   umgangen werden. Keine Entfernung anderer Betreiber oder fremder Zugänge.
5. Alte Anmeldewege ohne Kontoerstellung auf fehlende Betreiberrechte prüfen.
   Neue Anmeldung erneut bestätigen. Geschütztes Inventar mit `retired`
   vergleichen. Erst nach Vollständigkeitsnachweis, Freigabe und abgearbeiteter
   Abweichungsliste Schreibruhe beenden. Ohne Nachweis bleibt der Wechsel offen.

## Rückweg

| Letzte bestätigte Phase | Vorgehen beim Abbruch |
| --- | --- |
| Nur vorgemerkt | Nichts aktivieren. Vorhandene Entwürfe erhalten und die zuständige Person über die Sperre informieren. |
| Transaktion noch offen | Vollständig zurückrollen. Vorzustand der UUID und Bindungen erneut lesen. Bei ungewissem Commit zuerst Beleg und Nachzustand abgleichen. |
| Neue Bindung aktiv | Alten Zugriff erneut beweisen. Vorzustand der Betreiberliste kontrolliert herstellen. Nur die nachweislich in diesem Vorgang erzeugte Bindung bei unverändertem Zustand zurücknehmen. Eine bereits vorher existente Bindung bleibt bestehen. Neue Provider- oder Kontaktdaten nicht blind überschreiben. |
| Betreiberliste oder Kontakt geändert | Nur freigegebene eigene Änderungen gegen den dokumentierten Nachzustand zurücknehmen. Erst alten Zugang sicher wiederherstellen und bestätigen. Sitzungen erneut verifizieren, alte Tokens nicht aus einer Sicherung reaktivieren. |
| Persönliche Zuordnung erweitert | Nur unveränderte, neu erzeugte Verknüpfungen dieses Vorgangs in umgekehrter Reihenfolge isolieren. Neu entstandene Inhalte erhalten. Bei Änderungen fachlich abgleichen und anhalten. |
| Unklarer oder beschädigter Zustand | Schreibruhe erhalten. Sicherung in isoliertes Ziel zurückholen, Differenzen identifizieren, nur betroffene und geprüfte Daten mit gesonderter Freigabe wiederherstellen. Kein Zurücksetzen geteilter Volumes über laufende Daten. |

Rückweg ebenfalls unter Vorgangssperre ausführen. Bereits erreichter Vorzustand
ist ein wirkungsloser Wiederholungsfall. Widerspruch oder zwischenzeitliche
Änderung bedeutet anhalten. Abschließend mit `rollback` vergleichen und
Bereichsgrenzen, Schlüssel, Provider, Sessions und tatsächlichen Zugang separat
bestätigen.

## Spätere Abnahme mit synthetischen Daten

Erst nach Testfreigabe. Zwei getrennte Konten und ein gemischter persönlicher
Bestand. Abgelaufene oder wiederverwendete Nachweise, falsche UUID, neue
Adresse auf zweitem Konto, unbestätigter Kontakt, parallele Anmeldung, OAuth
mit alter E-Mail, abgebrochener Commit, doppelte Ausführung und zweimaliger
Rückweg. Fehlendes Videoteil, vertauschte Nachricht, fremder Skill-Verweis,
ersetzte Erinnerung, abgelaufene Entwürfe, geändertes Profil und ungesicherter
Checkpoint müssen sichtbar werden. Für jeden Fehler unveränderte Fremddaten,
keinen zusätzlichen Betreiber und keine neu angelegten Konten nachweisen.
