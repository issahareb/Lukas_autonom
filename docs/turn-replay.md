# Vergleich einzelner Textaufträge

## Was sich ändert

Für öffentliche Seiten gelten dieselben kurzlebigen Quellenbelege wie für URL-Abrufe. Nur parallele identische MCP-Kataloganfragen desselben Auftrags mit gleichem Abbruchsignal können eine Suche teilen. Die Ausführung eines Tools wird dadurch nie freigegeben. Interaktive Browseraktionen und externe MCP-Aufrufe werden weiter ausgeführt. Eine wiederholte Suche kann einen Hinweis auslösen.

Bei einem Modellwechsel einschließlich eines Ersatzmodells wird der Kontext aus dem Verlauf für das jeweilige Modell aufgebaut. Auch aus gemischten Runden kommen ältere erfolgreiche Leseergebnisse für eine frühere Verdichtung infrage. Die Übergabe nutzt den vorhandenen Ergebnisleser mit Originalzugriff. Die jüngste Runde, geschützte Ergebnisse, Fehler und Aktionen erhalten keine zusätzliche Verdichtung durch diese Regel. Die normale Kontextgrenze gilt weiterhin.

## Freiwillige Aufzeichnung

Nur für eine isolierte, selbst betriebene Entwicklungsinstanz mit zuvor freigegebenen, bereinigten Textdaten. Keine Kunden-, Login- oder Produktivdaten verwenden. Die Erkennung typischer Geheimnisse ist unvollständig. Nachrichten, Systemvorgaben, Schemata und Ergebnisse können vertrauliche Informationen enthalten. Keine Aufzeichnungen oder Schlüssel ins Repo laden.

- Nur unter `NODE_ENV=development` außerhalb des Workspace-Modus. `LUKAS_REPLAY_TURN` muss exakt der einmaligen UUID im Header `x-lukas-turn` entsprechen. Für `LUKAS_REPLAY_KEY_HEX` einen separaten zufälligen 32-Byte-Schlüssel als 64 Hexzeichen geschützt hinterlegen.
- Der private Chatpfad erfasst die ursprüngliche Frage, Modellversuche mit aufbereiteten Nachrichten, Schemata, Antworten, Verbrauch und Dauer sowie Werkzeugrunden vor der UI-Kürzung und die Endantwort. Keine internen Denkspuren oder Rohdaten des Provider-Transports. Separat ausgeführte Hintergrundaufträge sind kein Bestandteil einer vollständigen Chatmessung.
- Die Aufzeichnung selbst startet keine Aufgabe. Eine reguläre Modellanfrage kann weiterhin kostenpflichtig sein. Nur bereits verfügbare lokale Testdaten und simulierte Adapter für kostenlose Vergleiche nutzen.
- Kein Export bei fehlendem Abschluss, erkannten Geheimnissen, Anhängen der Ausgangsfrage oder Überschreiten von 16 MiB bzw. 2048 Ereignissen. AES-256-GCM, neue Datei mit Modus 0600 im temporären Verzeichnis als `lukas-<UUID>.replay`. Löschung nach einer Stunde bei laufendem Prozess. Nach Abstürzen Reste manuell entfernen. Variablen nach Gebrauch entfernen.
- Offline liest `node scripts/turn-replay.mjs vorher.replay nachher.replay` ein Paar mit identischer Frage. Optional separater Schlüssel über `LUKAS_REPLAY_AFTER_KEY_HEX`. Ohne zweite Datei nur Bestandsaufnahme. Die Konsole zeigt ausschließlich Kennzahlen. `openReplay` liefert im Speicher auch Originaldaten. `next(name, args)` akzeptiert ausschließlich die aufgezeichnete Reihenfolge und exakte Argumentzeichenfolge. `finish()` verlangt vollständigen Verbrauch. Abweichungen lösen niemals echte Tools aus.

## Aussagegrenzen

Gleiche Frage allein genügt nicht. Vor einer Bewertung Ausgangszustand, Modellvorgaben, Quellenstand und Berechtigungen abgleichen. Unabhängig prüfen, ob alle Teilaufgaben korrekt abgeschlossen wurden, Belege erhalten sind, Rückfragen und manuelle Eingriffe zunehmen oder erforderliche Freigaben fehlen. Ein statischer Ablauf belegt keine gleichwertige autonome Planung. Werte für Qualität und Autonomie bleiben bis zur gesonderten Bewertung offen.

Gemeldete Modellkosten sind keine Schlussrechnung. Fehlende Beträge bleiben unbekannt. Suchgebühren, externe Dienste und spätere Korrekturen anhand der Abrechnung abgleichen und Doppelzählung ausschließen. Für bewertete Paare und Mischkalkulation gelten [Vergleich](turn-efficiency.md) und [Modellauswahl](reviewed-efficiency.md). Historische Vorschauen können fehlende Originale nicht ersetzen.
