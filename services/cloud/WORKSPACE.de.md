# Arbeitsbereich und Skill-Marktplatz

## Was ist enthalten?

Der iPhone-Client und die Cloud-Erweiterung gehören zum selben Quellstand. Für diesen Bereich ist ein angemeldetes Cloud-Konto nötig. Der lokale Editor und die Cloud-IDE werden [separat beschrieben](README.md#iphone-workspace). Die vorhandenen Abonnements bleiben unabhängig vom Verkauf einzelner Skills.

## Bedienung

- In einem angemeldeten Cloud-Konto öffnet der Knopf im Chat den aktuellen Tag. Die Übersicht enthält Aufträge, ungelesene Ergebnisse, bewährte Fähigkeiten, Tagesfolgen, Abzeichen und gemeinsame Ziele. Die Quelle der Tagesfolge sind interaktive Nutzeranfragen. Das Fenster umfasst maximal 366 Tage und die letzten 2.000 aktiven Stunden. Zeitumrechnung erfolgt auf dem Gerät.
- Projekte geben ausschließlich die eingetragenen Aufgaben und Notizen frei. Einladungen verfallen nach einem Tag und gelten einmal. Änderungen prüfen Mitgliedschaft und Versionsnummer. Bei Konflikten den eigenen Entwurf mit der neuen Fassung abgleichen. Ergebnisse oder ganze gespeicherte Gespräche lassen sich als bearbeitete Textkopie für 30 Tage freigeben. Systemtexte, Anhänge und Werkzeugprotokolle sind ausgeschlossen. Öffentlich lesbare Kopien müssen vor der Freigabe auf vertrauliche Inhalte geprüft werden.
- Nachrichten werden durch den Betreiber veröffentlicht. Die App filtert Nachrichten und freigegebene Angebote nach den gewählten Themen. Es gibt keinen externen Nachrichtenabruf.
- Der Editor zeigt eine geordnete Schrittliste mit Vorwärtssprüngen, JSON-Import und -Export sowie einer Vorschau. Die Integrationsvorlagen erstellen überprüfbare Chatentwürfe. Verfügbarkeit konkreter Werkzeuge hängt vom angeschlossenen LUKAS ab. Keine Ausführung fremder Skripte und kein neuer Zugang zu externen Diensten. Das Entwicklerportal unterstützt Veröffentlichung und Übernahme deklarativer Vorlagen. Es ist kein allgemeiner Plug-in-Host.
- Identische Erinnerungen können nach Zustimmung im Hintergrund archiviert werden. Wiederherstellung innerhalb von 30 Tagen pausiert die Bereinigung. Hintergrundlernen erfordert separate Zustimmung, die bestehende Freigabe je privatem Skill und LUKAS_DESK_LEARNING=on. Diese Modellaufrufe würden im Betrieb das Kontingent belasten. Standardmäßig bleibt das Modell im Hintergrund aus.
- Der neue Marktplatz bietet kostenlose und kostenpflichtige Einreichungen mit bis zu vier neu kodierten Beispielbildern. Nur der freigegebene Titel, der öffentliche Schrittentwurf, die Beschreibung und die ausgewählten Bilder gehören ins Angebot. Die Moderation sieht die gesamte Einreichung. Die alte kostenlose Galerie bleibt separat. Automatische Aktualisierungen sind nur für einzeln abonnierte Kopien im neuen Marktplatz möglich. Jede Aktualisierung deaktiviert die automatische Nutzung und widerruft Kopierlinks.

## Serveranbindung

Die Implementierung liegt in [src/workspace](src/workspace). Der Server richtet die Tabellen in der bestehenden Cloud-Datenbank ein. Ein separates Kopier- oder Kompositionsskript entfällt. Der Bilddienst kodiert jedes hochgeladene JPEG mit dem im Container enthaltenen FFmpeg neu. Er verarbeitet nur ein Bild aus der Standardeingabe und begrenzt Pixelzahl, Datenmenge und Laufzeit.

Benötigt werden die bestehende Sitzungsprüfung, geprüfte Betreiberidentitäten, PostgreSQL mit search_path cloud, das Lernmodul und der vorhandene Apple-Signaturprüfer. Der neue Bereich /api/cloud/workspace ist registrierten Konten vorbehalten. Öffentliche Ergebnislinks unter /result sind widerrufbar und liefern ausschließlich maskierten Text. Summen und Experimente werden serverseitig gebildet.

## A/B-Vergleiche

Ohne LUKAS_DESK_TRIAL bleibt die App bei der bisherigen Darstellung. Zusätzlich ist freiwillige Teilnahme im Bereich Wissen und Einstellungen erforderlich. Nur eine Variante je Konto und Versuch. Neue Versuchsreihen benötigen eigene IDs. Die Zuordnung läuft 30 Tage. Der Widerruf entfernt Zuordnung und Ereignisse. Eine neue Zustimmung kann eine neue Zuteilung auslösen.

| Kennung | Vergleich |
|---|---|
| billing-v1 | Bestehende Darstellung gegenüber zusätzlichem Tagesdurchschnitt, echter Jahresersparnis und Einstiegsempfehlung |
| value-v1 | Bestehende Vorteile gegenüber persönlichen Schwerpunkten oder einer Nutzungsübersicht |
| timing-v1 | Bei neuen, teilnehmenden Konten innerhalb des ersten Tages nach Registrierung, nach positivem Ergebnis, ab 80 Prozent Nutzung oder bei gezielter Premium-Nachfrage |
| renewal-v1 | Bestehende Ansicht gegenüber einem Nutzungsrückblick und Tarifvergleich bei aktiven Abos |

Nur die vorhandenen StoreKit-Preise und Laufzeiten verwenden. Kein neues Probeabo, keine Preisänderung und keine simulierte Abo-Pause. Der Betreiber sieht Zuweisungen, Ansichten, Kaufstarts, bestätigte Neukäufe innerhalb von 30 Tagen, Wiederkehr am siebten Tag, aktuell deaktivierte Verlängerungen und durchschnittliche erfasste Anbieterkosten. Historische Rückerstattungen, gelöschte Konten und ein Widerruf können die Kohorten ändern. Kein automatischer Gewinner. Die Kostenkennzahl allein beschreibt keinen Deckungsbeitrag.

## Kauf und Abrechnung

Kostenlos ist die Vorgabe. Für jeden zu verkaufenden Skill muss der Betreiber ein eigenes von Apple freigegebenes, nicht verbrauchbares Einmalkaufprodukt mit dem Präfix digital.hareb.lukas.skill. hinterlegen. Die Zuordnung ist eindeutig und bleibt bei späteren Fassungen stabil. Abos laufen getrennt. LUKAS_SKILL_STORE ist standardmäßig off. Sandbox und Production sind getrennte Konfigurationen und müssen getrennte Datenbanken verwenden. Produkt und Umgebung müssen zur tatsächlichen App passen. Die App liest den Preis von StoreKit. Der Server prüft signierte Transaktionen, Konto, Produkt, Umgebung, Rückerstattung und ältere Wiederholungen. Wiederherstellung ist an das ursprüngliche LUKAS-Konto gebunden. Die Verarbeitung von Apple-Benachrichtigungen muss vor dem Verkaufsstart funktionieren.

Ab dem ersten Verkauf erhält der Ersteller 95 Prozent und Hareb Digital 5 Prozent. Es gibt keine Einführungsphase. Zahlungen bleiben deaktiviert. Ausschlaggebend ist der tatsächlich abgerechnete Nettoerlös. [src/workspace/settlement.ts](src/workspace/settlement.ts) verarbeitet eindeutig referenzierte, bereits abgeglichene Abrechnungszeilen in kleinsten Währungseinheiten je Produkt und Währung. Korrekturen und Erstattungen werden als negative Zeilen mit eigener Referenz gebucht. Rundung erfolgt kumuliert. Gemeldete Ladenpreise erzeugen keine Gutschrift. Eine Überweisung, Identitätsprüfung und automatische Anbindung der Apple-Finanzberichte sind nicht enthalten. Vor realem Betrieb die Auszahlungsabwicklung und Bedingungen freigeben.

## Lokal prüfen

Mit Node, den installierten Projektabhängigkeiten und FFmpeg im Suchpfad lassen sich die Einzeltests aus dem Projektstamm starten.

```sh
node --import tsx --test services/cloud/src/workspace/*.test.ts
```

Der [Cloud-Test](cloud.test.mjs) benötigt eine isolierte lokale PostgreSQL-Testumgebung. Er nutzt synthetische Apple-Belege und Testkonten. Vor dem Verkauf bleiben echte Produktfreigaben, StoreKit-Sandbox, Rückerstattungen, Wiederherstellung nach Gerätewechsel und Abgleich mit den Apple-Abrechnungen gesondert zu prüfen.
