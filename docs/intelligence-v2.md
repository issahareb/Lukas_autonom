# Persönlicher L.U.K.A.S. · Ereignisse und Ergebnisprüfung

Die Funktionen beziehen sich auf autonome Läufe. Der interaktive Chat, das öffentliche Widget und die Telefonie behalten ihre bisherigen Abläufe. Der Enterprise-Dienst läuft mit einer eigenen Datenbank, anderen Freigaben und einem eigenen Berechtigungsmodell.

## Betrieb

Die Erweiterung ist standardmäßig aus. Vor der Aktivierung mindestens ein vom ausführenden Modell unabhängiges, für private Daten freigegebenes Modell bereitstellen. Für den Betrieb mit mehreren möglichen Autoren mehrere Prüfer freigeben. LUKAS_REVIEW_MODELS enthält durch Komma getrennte Werte im Format Anbieter und Modell, zum Beispiel `local:pruefer-a,local:pruefer-b`. Die Namen im Beispiel sind Platzhalter. LUKAS_SUPERVISION=true aktiviert die Erweiterung beim Dienststart. LUKAS_BACKGROUND_PAUSED und LUKAS_AUTONOMY_ENABLED haben weiterhin Vorrang. PostgreSQL muss das Erstellen von Tabellen, Funktionen und Triggern im privaten Schema erlauben.

Ein neuer Zieleintrag, geänderte Zieldaten, eine erteilte Freigabe und eine Antwort auf eine Meldung wecken die Prüfung des Arbeitsbedarfs. Sie läuft erst nach dem Commit. Signale werden für fünf Sekunden gesammelt und höchstens alle fünf Minuten verarbeitet. Der reguläre Zeitgeber bleibt aktiv. Bei einer unterbrochenen Benachrichtigungsverbindung greift die Abfrage im Abstand von 30 Sekunden. Mehrere Instanzen teilen einen Eintrag und die vorhandene PostgreSQL-Sperre. Bei fehlendem Budget, Pause oder fehlendem Anlass startet kein neuer autonomer Modellauftrag. Der Standardzeitgeber bleibt auch für verpasste Ereignisse erhalten.

## Prüfung und Wiederaufnahme

Der Auftrag wird nach der Ausführung atomar als ausstehend markiert. Der Prüfer erhält einen begrenzten Auszug der aktiven Ziele, den Ergebnisentwurf und Werkzeugnamen mit Erfolgskennzeichen. Diese Angaben können vertraulich sein. Tagebuch, Freigabeparameter und Werkzeugargumente werden nicht separat übergeben. Bei lokalen Autoren sind ausschließlich lokale Prüfmodelle zulässig. Modelle mit identischer Kennung sind ausgeschlossen. Unterschiedliche Aliasnamen desselben physischen Modells muss der Betreiber vermeiden.

Mehrere Worker können unterschiedliche offene Prüfungen übernehmen. Ein gespeicherter Entwurf kann nach einem Neustart weiter geprüft werden. Bei unklarem Ausgang nach dem Start eines Modellaufrufs erfolgt keine automatische Wiederholung. Eine Prüfung ohne gültiges Urteil erzeugt keine positive Zusammenfassung. Die Prüfung kontrolliert den Ergebnisbericht. Bereits ausgeführte Handlungen werden dadurch nicht rückgängig gemacht. Die bestehenden Freigaben für Werkzeuge bleiben maßgeblich.

Bei laufendem Worker werden übernommene, nach zwei Minuten noch offene Prüfungen und nach 24 Stunden nicht abgearbeitete Entwürfe als ungeklärt beendet. Der Entwurf wird aus der Warteschlange entfernt. Bei deaktivierter Funktion findet keine Bereinigung durch diesen Worker statt. Vor dem Abschalten offene Prüfungen prüfen. Die Trigger lassen sich bei Bedarf separat über die Namen lukas_goal_wake, lukas_approval_wake und lukas_reply_wake entfernen.

## Lernen und Verbrauch

Ein Prüfablauf besteht aus zwei bis fünf fest erlaubten Schritten. Eine Folge wird in der jeweiligen Aufgabenklasse wiederverwendet, sobald sie mindestens dreimal bestätigt und kein einziges Mal abgelehnt wurde. Es zählen die letzten 20 Entscheidungen innerhalb von 30 Tagen. Eine geänderte Schrittfolge wird getrennt bewertet. Die Historie enthält Modell, Urteil, Kategorie, Prüfschritte, Zeitpunkt und Tokens. Modelltext wird nie zu einer frei ausführbaren Anweisung. Die zugelassenen Prüfmodelle werden über normale Aufträge bis zu fünf Messungen je Modell verteilt. Danach bevorzugt der Dienst die niedrigste durchschnittliche Tokenzahl. Tatsächliche Preise pro Anbieter, Cachetarife und Antwortqualität sind gesondert zu vergleichen.

## Test

Im API-Arbeitsverzeichnis mit installiertem Projekt, Node.js und einem lokalen PostgreSQL-Administrationszugang in ADMIN_DATABASE_URL ausführen.

```sh
node --import tsx scripts/check-supervision.mjs
```

Der Test erstellt eine zufällig benannte Datenbank auf 127.0.0.1 und verwendet einen lokalen HTTP-Testserver. Er benötigt keine produktiven Schlüssel. Zusätzlich prüft npm run typecheck die bestehenden Regressionstests. Vor produktiver Aktivierung dieselben Aufgaben mit freigegebenen echten Modellen abnehmen.

## Nur Ereignisse freigeben

LUKAS_GOAL_EVENTS_ONLY=true und LUKAS_SUPERVISION=true aktivieren ausschließlich den ereignisgesteuerten Ziellauf einschließlich der Ergebnisprüfung auch bei aktiver Hintergrundpause. Die bisherige periodische Zielschleife bleibt in diesem Modus aus. Andere Dienste beachten unverändert LUKAS_BACKGROUND_PAUSED. Zum Beenden dieser Ausnahme LUKAS_GOAL_EVENTS_ONLY auf false setzen. Die erste Aktivierung testet vor dem Öffnen des HTTP-Ports eine synthetische Rechenaufgabe mit Luna, eine korrekte Antwort und eine absichtlich falsche Antwort mit Terra und Sol. Dafür müssen die beiden Prüfmodelle freigegeben sein. Die Testdaten für die Wiederverwendung einer bewerteten Routine bleiben in einer temporären Tabelle. Nach erfolgreicher Abnahme wird der Prüfstand in der Datenbank vermerkt.
