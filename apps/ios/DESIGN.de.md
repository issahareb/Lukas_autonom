# LUKAS für iPhone

## Gestaltung

Die große Kachel übernimmt die Augenfarbe. Nur die Farbfläche ist abgerundet. Die SceneKit-Ansicht liegt vor der einzeiligen Begrüßung und darf über die Kachel hinausragen. Die Augen bewegen sich zuerst, der Kopf folgt nach 90 Millisekunden. Bei reduzierter Bewegung ruht die zusätzliche Verschiebung.

Personal zeigt offene Ziele und Freigaben. Cloud zählt geplante, nicht pausierte Aufträge und ungelesene Ergebnisse. Ein einzelner positiver Zähler nutzt die volle Breite. Ohne positive Zähler bietet die Startseite einen nächsten Schritt aus den verfügbaren Hinweisen, Gesprächen oder Tagesideen an. Der Vorschlag für ein Handyspiel setzt ein angemeldetes Pro- oder Max-Konto ohne Gast- oder Einladungsstatus voraus. Ein Tipp auf eine neue Idee in der großen Kachel füllt den Entwurf. Die Anzeige selbst startet keinen Modellaufruf.

Freie Plätze nach den Zählern gehen zuerst an ungelesene E-Mails, dann an das Wetter. Bleibt die Zeile leer, erscheint der nächste Schritt. Bei zwei belegten Plätzen ruht die zusätzliche Aktualisierung.

### Live-Daten

- Personal fragt den authentifizierten Endpunkt `GET /lukas/home/unread-mail` nur bei einem Mail-Hinweis ab. Der private Server liest bei aktiviertem Mailmodul mit dem eingerichteten IMAP-Zugang ausschließlich `STATUS INBOX (UNSEEN)`. Gleichzeitige Aufrufe teilen die laufende Anfrage. Nur positive Werte erscheinen. Die sichtbare Startseite aktualisiert nach etwa zwei Minuten. Ein Tipp erstellt einen Entwurf. Reine MCP-Hinweise und die Cloud-Anmeldeadresse liefern keinen IMAP-Zähler.
- Unter Einstellungen → Startseite → Wetter vor Ort kann der Nutzer die iOS-Freigabe anfordern. Die App rundet den Standort auf ein Raster von 0,05 Grad und ruft die aktuellen Bedingungen über Apple WeatherKit ab. Bei sichtbarer Startseite gilt der Wert zehn Minuten. Die Kachel verlinkt die Apple-Wetter-Datenquellen. Ohne Freigabe, Daten oder Quellenkennzeichnung bleibt sie verborgen.
- Für den Geräteexport der Haupt-App WeatherKit in den App-ID-Funktionen und den App-Diensten bei Apple aktivieren und das Profil aktualisieren. Die Erweiterungen brauchen diese Berechtigung nicht. Keine Standortdaten an den LUKAS-Server senden.

„Für dich“ zeigt eine Vorschau mit höchstens einer weiteren Kartenkante. Das Menü öffnet bei 44 Prozent der verfügbaren Höhe, wächst beim Hochziehen bis 82 Prozent und scrollt durch alle gelieferten Karten. Der Pfeil, Herunterziehen oder ein Tipp außerhalb schließen es. Die oberste Vorschau erscheint im Menü zuerst.

| Element | Entscheidung |
| --- | --- |
| Start | Die Sprachaktion nutzt die vorhandene Einwilligung. Projekte öffnen die Cloud-Bibliothek oder den Codebereich in Personal. In der Demo und für Gäste führt der Arbeitsplatz zum lokalen Editor. |
| Verlauf | Die aktive Zeile trägt eine dezente Akzentfarbe. Unter dem Profil bleiben die Suche links und der einzige runde Stift rechts erreichbar. Bei Suchfokus macht das Profil Platz für die Tastatur. |
| Chat | Neutrale eigene Nachrichten, mehr Zeilenabstand für Antworten, helle und dunkle Schreibfläche. Plus-Menü und Reflex aus #306. |
| Navigation | Start, Ziele und Werkzeuge stehen unten in einer Zeile. Die Tastatur ersetzt die Leiste. |
| Werkzeuge | Schnellzugriff vor Erstellung und Verwaltung. Personal durchsucht die vorhandenen Werkzeugnamen lokal. In Cloud bleibt die Auswahl kontogebunden. |
| Gedächtnis | Direkt wählbare Bereiche, flache Liste, weiterhin seitenweise geladen. Die separate 3D-Ansicht wird in #307 bearbeitet. |
| Weitere Seiten | Einheitliche Überschriften, Bedienelemente und Flächen in Einrichtung, Sprache, Aufgaben, Einstellungen, Projekten, Marktplatz und Tarifen. |

## Für die spätere Geräteabnahme

- Ohne Zähler, mit nur einem Zähler und mit beiden Zählern prüfen. Bei 1, 2 und 17 lokalen Vorschlägen die Kartenkanten, das Scrollen, alle Schließgesten und die Rückkehr zum unveränderten Entwurf beobachten.
- Bei langen Namen, weißem Akzent und reduzierter Bewegung die Lesbarkeit, die Antenne und den Abstand zu Datum und Tasten prüfen.

- Auf kleinem iPhone und Pro Max die Begrüßung, den Übergang zum Schreiben und die Höhe des Verlaufs mit ein- und siebenzeiliger Eingabe beurteilen. Bei offener Tastatur das Plus-Menü öffnen und wieder schließen. Entwurf und Cursor sollen erhalten bleiben.
- Mit VoiceOver, großer Schrift und reduzierter Bewegung ausprobieren. Alle Vorschläge müssen ohne Überschneidungen erreichbar sein. Bei weißem Akzent besonders die Symbole und den Fokusrand kontrollieren.
- Personal, Demo, Gast und Cloud nebeneinander durchgehen. Die Suche darf keine zusätzlichen Werkzeuge freischalten. Die Zugänge zu Skills, Freigaben, Not-Stopp, Datenschutz und Widerruf dürfen nicht verloren gehen.
- Bei schnellem Wechsel zwischen Gedächtnisbereichen dürfen verspätete Antworten keine fremden Zeilen einblenden. Die Gehirnansicht separat mit #307 betrachten.
- In einer isolierten Demo die Meldungen für Live-Freigabe, Aufnahme, Löschen, Preise und Kaufbestätigung in beiden Erscheinungsbildern überprüfen. Keine realen Vorgänge auslösen.

Diese Liste beschreibt die geplante Abnahme. Für diesen Entwurf liegen keine Laufzeitergebnisse vor.
