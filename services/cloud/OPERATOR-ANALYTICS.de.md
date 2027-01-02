# Betreiberanalyse

Zugang über Einstellungen → Betreiber · Analyse mit einem bestätigten Betreiberkonto. Die bisherigen Sperren für Store-Konfigurationen bleiben bestehen. Die API autorisiert jeden Abruf erneut. Die Antwort ist privat und wird nicht zwischengespeichert.

- 1, 7, 30 oder 90 UTC-Kalendertage. Modell- und Dienstekosten in USD aus dem Buchungsprotokoll. Schätzungen sind Teil des gebuchten Betrags. Reservierungen werden separat ausgewiesen. Buchungen können mehrere Versuche pro Auftrag enthalten.
- Die Kontenliste enthält je Seite 40 Konten. Der Betreiber sieht bei vorhandener Identität die E-Mail-Adresse, andernfalls die Einladungsnotiz oder eine Kurzkennung. Anmeldung, letzte Vordergrundaktivität und die grobe Sitzungszeit sind unterschiedliche Messwerte. Fehlende Daten werden nicht als Nutzung gewertet.
- Ab Aktivierung zählt der Server festgelegte Aktivitätskategorien. Die App meldet den aktiven Vordergrund bei entsperrtem Konto. Bestehende Apps liefern diesen Messwert erst nach einem Update. Wechsel aus dem Kontrollzentrum können erneut zählen. Verpasste Meldungen werden nicht nachträglich rekonstruiert.
- Statuswerte von Aktionen stammen aus den noch vorhandenen Einträgen in chat_actions. Die Fehlerzahl von Anfragen bezieht sich auf den HTTP-Status. Auftragsfehler nach Beginn eines Streams werden separat gezählt.
- Keine Bildschirmaufzeichnungen, Inhalte, Tastatureingaben, Werkzeugargumente oder API-Schlüssel. Tagesdaten werden 90 Tage gehalten. Der Betreiberbeleg eines Resets bleibt bis zu 365 Tage ohne Chatinhalt erhalten. Vor Aktivierung die Offenlegung der Messwerte und Aufbewahrungszeiten in der App abgleichen.
- Ein Reset setzt die Zählung des aktuellen Monatskontingents nach der letzten Buchung neu an. Offene Reservierungen und veraltete Bestätigungen verhindern den Reset. Ausgaben, Ablauf und die gemeinsame Kostengrenze bleiben erhalten. Einladungen belasten zusätzlich das vergebene Budget. Free-Zeitfenster und externe API-Schlüssel werden nicht verändert.

Abnahme mit synthetischen Konten vorsehen. Insbesondere Nichtbetreiber, Entzug der Rolle, leere Konten, Zeitgrenzen, Doppeltippen, konkurrierende Buchungen, Tarifwechsel und unveränderte Kostenbelege prüfen.


## Kontingente und Updates

Jede Freigabe und jedes Kontingent bleibt in der vorhandenen PostgreSQL-Datenbank. Die Schema-Erweiterung ist wiederholbar. Ein neuer Server-Commit oder App-Build erstellt weder ein neues Konto noch eine neue Periode. Beim Aktualisieren dieselbe Datenbank, dieselbe Identität und die vorhandenen Sitzungs- und Verschlüsselungsschlüssel weiterverwenden. Vor einer Datenbankumstellung Wiederherstellbarkeit und Zuordnung der Konten separat nachweisen. Alte Server, die die Reset-Grenze noch nicht lesen, vor dem ersten Reset aus dem Verkehr nehmen. Bei einer Rückkehr zu älterem Code die Auswertung der Grenze beibehalten. Die üblichen Ablaufdaten von Einladungen und Tarifen gelten weiter.

Der Betreiber bestätigt das Konto mit Kurzkennung. Die Transaktion sperrt das Konto und verlangt dieselbe Periode, den gleichen letzten Reset und dieselbe letzte Buchung. Jede weitere Buchung erfordert eine neue Bestätigung. Neue und alte Buchungsdaten bleiben im Kostenbericht. Beim Upgrade wird die Reset-Grenze der Vorgängerperiode berücksichtigt. Die Differenzierung nach Betreiber, Tarif, Serverstand (sofern verfügbar), Restanteil starker Modelle, Suchkontingent, Token und gebuchten USD-Beträgen bleibt 365 Tage gespeichert. Die Anzeige filtert nach dem Zeitpunkt der Freigabe. Die Abschnitte vor und nach einem Reset umfassen jeweils die Buchungen bis zum benachbarten Reset oder zur Periodengrenze. Sie können über den gewählten Berichtszeitraum hinausreichen. Gesamtkosten immer aus den Buchungen berechnen.

## Freiwilliger Abo-Vergleich

Eingeladene und befristete Testkonten können in den Kontoeinstellungen bewerten, wie viel sie im Vergleich zu ChatGPT, Claude, Gemini oder einem anderen Abo erledigen. Die Antwort ist subjektiv. Keine Freitexte, kein automatisches Versenden. Ein erneuter Versuch mit derselben Anfrage-ID erzeugt keinen zweiten Eintrag. Neue Antworten bleiben mit Serverstand, Konto, Tarif und Reset-Anzahl der jeweiligen Periode bis zu 365 Tage erhalten. Kontolöschung entfernt die Antworten. Die Übersicht berücksichtigt im Zeitraum je Konto und Vergleichsdienst die letzte Bewertung ohne und die letzte mit Reset getrennt. Dasselbe Konto kann in beiden Gruppen vorkommen. Einzelbewertungen und Resets sind auch im persönlichen Datenexport enthalten.

## Abnahme vor Freigabe

Mit einer getrennten Testdatenbank dasselbe Schema zweimal anwenden, eine eingelöste Einladung verwenden und die App erneut verbinden. Konto, Tarif, Periode, Restkontingent, Ablauf und Buchungssumme müssen identisch bleiben. Eine Reservierung offen halten und einen Reset versuchen. Nach Abschluss mit aktualisiertem Stand zwei gleiche Bestätigungen senden. Nur eine darf erfolgreich sein. Nach einer weiteren Buchung erneut starten und zweiten Reset ausführen. Die Gesamtausgaben müssen jede Buchung genau einmal enthalten und beide Resets müssen aufrufbar bleiben. Dieselbe Bewertung wiederholen, nach einem Reset neu bewerten, anschließend nach Dienst und Phase auswerten. Auch abgelaufene Einladungen, fehlendes Betreiberrecht und die gemeinsame Einladungsgrenze berücksichtigen.
