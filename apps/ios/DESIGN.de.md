# LUKAS für iPhone

## Gestaltung

Die große Kachel übernimmt die Augenfarbe. Der bewegliche Kopf darf über den abgerundeten Rand hinausragen. Gehäuse, Rahmen, Ohren, Punkte und Antenne haben auf der Startseite eigene deckende Materialien. Die Akzentfarbe ändert weiterhin Augen, Mund und Lichtreflexe im Visier.

Beim Vorladen auf dem Gerät prüft die App in einer kleinen Frontalansicht die hellen Gehäuseflächen und das dunkle Visier. Fehlen sie, versucht sie eine zweite 3D-Darstellung mit eigener Beleuchtung. Schlagen beide Bildproben fehl, bleibt auf der Startseite die vollständige Kopfgrafik sichtbar. In diesem Fall bewegt sich der Kopf nicht. Die Prüfung läuft einmal pro Modell außerhalb des Hauptthreads.

Beim Loslassen hält Lukas auf der sichtbaren Startseite den Blick 1,6 Sekunden am letzten Berührungspunkt. Ein neuer Tipp lenkt ihn sofort um. Bei der Rückkehr bewegen sich die Augen zuerst und der Kopf folgt nach 90 Millisekunden. Ein Seitenwechsel, eine abgebrochene Geste oder die Einstellung „Bewegung reduzieren“ beendet das Nachschauen.

Unter der Begrüßung steht ein Hinweis aus den bereits geladenen Daten des aktiven Kontos. Freigaben oder Ergebnisse haben Vorrang. Danach folgen neue Einträge im Lukas-Posteingang, ungelesene Antworten und offene Ziele oder geplante Aufträge. Ein Tipp öffnet den passenden Bereich oder das Gespräch. Liegt kein Hinweis vor, bleibt die bisherige Frage oder der Arbeitsstatus stehen. Beim Schreiben bleibt die Kachel kompakt. Die Anzeige löst keine zusätzliche Abfrage aus.

Personal zeigt offene Ziele und Freigaben. Cloud zählt geplante, nicht pausierte Aufträge und ungelesene Ergebnisse. Die Auftragskachel nennt auch den vorrangigen oder als Nächstes geplanten Auftrag. Bei sichtbarer, aktiver Startseite aktualisiert die App diese Daten etwa einmal pro Minute. Beim Schreiben, in der Demo und im Hintergrund pausiert die regelmäßige Abfrage.

Die Reihe umfasst höchstens zwei Kacheln. Freie Plätze gehen zuerst an ungelesene E-Mails, dann an das Wetter, den Lukas-Posteingang und schließlich den nächsten Schritt aus einem Gespräch oder Hinweis. Offene Freigaben zählen bereits zum Posteingang. Solange sie sichtbar sind, entfällt deshalb die zweite Gesamtsumme. Eine einzelne Kachel nutzt die ganze Breite. Die App zeigt keine Nullstände. Ohne Arbeit oder verwertbaren Kontext bietet sie zwei antippbare Beispiele für einen Auftrag an.

Eine zur Kachel gewordene Empfehlung entfällt im Stapel. Wenn dort wenig Inhalt übrig bleibt, kann Personal einen Entwurf zum vorrangigen Ziel oder zum Ordnen offener Aufträge anbieten. Sind die persönlichen Vorschläge ausgeschöpft, gibt es für angemeldete Pro- und Max-Konten zwei wechselnde Tagesideen. Dazu gehört der Entwurf für ein Handyspiel. Gastzugänge, Einladungen und abgelaufene Tarife sind ausgeschlossen. Beispiele und Tagesideen füllen nur den Entwurf. Die Anzeige startet keinen Modellaufruf.

### Live-Daten

- Personal nutzt vorrangig das verbundene Gmail-Plugin, sonst das konfigurierte IMAP-Postfach. Cloud bietet unter Einstellungen → Plugins → E-Mail-Postfach eine eigene Verbindung pro angemeldetem Konto. Die Google-Anmeldung allein genügt nicht. Die Startseite fragt bei freiem Platz etwa alle zwei Minuten die Anzahl ungelesener Nachrichten im Posteingang ab. Der Cloud-Zähler öffnet die Verwaltung des Postfachs. Die App speichert dort keine Zugangsdaten.
- Unter Einstellungen → Startseite → Wetter vor Ort kann der Nutzer die iOS-Freigabe anfordern. Die App rundet den Standort auf ein Raster von 0,05 Grad und ruft die aktuellen Bedingungen über Apple WeatherKit ab. Bei sichtbarer Startseite gilt der Wert zehn Minuten. Die Kachel verlinkt die Apple-Wetter-Datenquellen. Ohne Freigabe, Daten oder Quellenkennzeichnung bleibt sie verborgen.
- WeatherKit ist laut Betreiber aktiviert. Das Distributionsprofil der Haupt-App muss die Berechtigung beim Export enthalten. Die Erweiterungen brauchen diese Berechtigung nicht. Keine Standortdaten an den LUKAS-Server senden.

„Für dich“ zeigt eine Vorschau mit höchstens einer weiteren Kartenkante. Ein Tipp auf den Stapel klappt die Vorschläge direkt in der Startseite auf. Die erste Karte bleibt oben. Zähler und Vorschläge teilen sich einen Scrollbereich. Begrüßung, Eingabe und Navigation bleiben bedienbar. Der Pfeil klappt die Karten wieder zusammen. Bei einer einzelnen Karte öffnet ein Tipp direkt das Ziel oder übernimmt den Vorschlag als Entwurf.

| Element | Entscheidung |
| --- | --- |
| Start | Die Sprachaktion nutzt die vorhandene Einwilligung. Projekte öffnen die Cloud-Bibliothek oder den Codebereich in Personal. In der Demo und für Gäste führt der Arbeitsplatz zum lokalen Editor. |
| Verlauf | Die Seitenleiste belegt beim Tippen und Wischen 86 % der verfügbaren Breite, höchstens 360 Punkte. Ein Tipp rechts daneben schließt sie. Unter dem Profil bleiben die Suche links und der einzige runde Stift rechts erreichbar. Bei Suchfokus macht das Profil Platz für die Tastatur. |
| Chat | Neutrale eigene Nachrichten, mehr Zeilenabstand für Antworten, helle und dunkle Schreibfläche. Plus-Menü und Reflex aus #306. |
| Navigation | Start, Ziele und Werkzeuge stehen unten in einer Zeile. Die Tastatur ersetzt die Leiste. |
| Werkzeuge | Schnellzugriff vor Erstellung und Verwaltung. Personal durchsucht die vorhandenen Werkzeugnamen lokal. In Cloud bleibt die Auswahl kontogebunden. |
| Gedächtnis | Direkt wählbare Bereiche, flache Liste, weiterhin seitenweise geladen. Die separate 3D-Ansicht wird in #307 bearbeitet. |
| Weitere Seiten | Einheitliche Überschriften, Bedienelemente und Flächen in Einrichtung, Sprache, Aufgaben, Einstellungen, Projekten, Marktplatz und Tarifen. |

## Für die spätere Geräteabnahme

- In Personal acht offene Aufträge und drei offene Eingänge ohne Freigabe, Postfach oder Wetter anzeigen. Beide Kacheln müssen nebeneinander stehen und direkt zu den richtigen Daten führen. Danach eine Freigabe hinzufügen, die Eingänge erledigen und die Änderungen bei geöffneter Startseite beobachten. Eine passende Gesprächskachel soll den freien Platz nutzen.
- Ohne bisherige Aufträge die Beispiele antippen und den ungesendeten Entwurf kontrollieren. Bei Ablauf und Wechsel des Kontos die Tagesideen sowie die Trennung von privaten und verbundenen Postfächern prüfen.
- Ohne Zähler, mit nur einem Zähler und mit beiden Zählern prüfen. Bei 1, 2 und 17 lokalen Vorschlägen die Kartenkanten, das Scrollen, Auf- und Einklappen und den unveränderten Entwurf beobachten. Der Wechsel von mehreren Karten zu einer oder keiner Karte muss ohne leeren Stapel auskommen.
- Den Hinweis vor und nach einer Aktualisierung, beim Sperren und beim Kontowechsel prüfen. Eine veraltete Karte darf kein fremdes Gespräch öffnen. Bei einem Entwurf, Anhang oder laufenden Upload darf der Hinweis die Eingabe nicht ersetzen.
- Bei Limette, weißem Akzent und im Dunkelmodus den Wechsel vom Startbild zum bewegten 3D-Kopf prüfen. Das Gehäuse soll bei jeder Drehung sichtbar bleiben. Mit langen Namen die Abstände zu Antenne, Datum und Tasten prüfen.
- Links und rechts außerhalb des Kopfes tippen, nach einer halben Sekunde das Ziel wechseln und auch direkt auf Lukas tippen. Die letzte Blickrichtung muss bis zur Rückkehr erhalten bleiben. Mit Ziehen, mehreren Fingern, Tastatur, Seitenwechsel und reduzierter Bewegung wiederholen.
- Die Seitenleiste per Taste und Wischgeste öffnen. Auf einem Bildschirm mit 428 Punkten Breite bleiben rechts 68 Punkte zum Schließen. Suche, Stift und Wischaktionen einzelner Gespräche ausprobieren.

- Auf kleinem iPhone und Pro Max die Begrüßung, den Übergang zum Schreiben und die Höhe des Verlaufs mit ein- und siebenzeiliger Eingabe beurteilen. Bei offener Tastatur das Plus-Menü öffnen und wieder schließen. Entwurf und Cursor sollen erhalten bleiben.
- Mit VoiceOver, großer Schrift und reduzierter Bewegung ausprobieren. Alle Vorschläge müssen ohne Überschneidungen erreichbar sein. Bei weißem Akzent besonders die Symbole und den Fokusrand kontrollieren.
- Personal, Demo, Gast und Cloud nebeneinander durchgehen. Die Suche darf keine zusätzlichen Werkzeuge freischalten. Die Zugänge zu Skills, Freigaben, Not-Stopp, Datenschutz und Widerruf dürfen nicht verloren gehen.
- Bei schnellem Wechsel zwischen Gedächtnisbereichen dürfen verspätete Antworten keine fremden Zeilen einblenden. Die Gehirnansicht separat mit #307 betrachten.
- In einer isolierten Demo die Meldungen für Live-Freigabe, Aufnahme, Löschen, Preise und Kaufbestätigung in beiden Erscheinungsbildern überprüfen. Keine realen Vorgänge auslösen.

Diese Liste beschreibt die geplante Abnahme. Für diesen Entwurf liegen keine Laufzeitergebnisse vor.
