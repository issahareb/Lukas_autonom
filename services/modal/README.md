# Optionale Rechenaufträge über Modal

Railway stellt weiterhin die persönlichen Cloud-PCs, die IDE und die Arbeitsdateien bereit. Modal führt kurze, fest definierte Aufträge aus. Der Cloud-Dienst ruft ausschließlich geschützte Modal Functions auf. Es gibt keinen Zugriff auf die kostenpflichtigen Model APIs, keine öffentliche Rechenschnittstelle, keine Modal Volumes und keine dauerhaft warm gehaltenen Container.

## Funktionen

| Aufgabe | Auslösung und Grenzen |
| --- | --- |
| Hintergrund | Nach Freigabe auf Konten mit Auftragsfunktion. Qwen 2.5 1.5B Instruct erstellt Vorschauen aus bis zu 8.000 Zeichen Webseitentext beim Einrichten und bearbeitet einfache einmalige Zusammenfassungen mit mitgeliefertem Text. Ein Beispiel für einen Auftrag ist „Fasse den folgenden Text zusammen“ gefolgt von einem Doppelpunkt und dem Text. Kein Chatverlauf, keine Werkzeuge. |
| Spracherkennung | Im Plus-Menü eine kurze WAV-, MP3-, M4A- oder WebM-Datei auswählen und den Transfer bestätigen. Whisper Small transkribiert maximal 120 Sekunden. Live-Anrufe und die normale Sprachverbindung bleiben unverändert. |
| Gedächtnis | Der Indexdienst übergibt bis zu acht Erinnerungen eines einzigen Kontos pro Aufruf. Er verwendet den vorhandenen MiniLM-Encoder und dieselben Gewichte für kompatible 384-Bit-Vektoren. Die Suche selbst und der Ersatz bei Ausfall laufen lokal. |
| Texterkennung | Im Plus-Menü eine JPEG- oder PNG-Datei mit maximal 12 Megapixeln oder eine PDF mit höchstens vier Seiten auswählen. EasyOCR verarbeitet die Seiten auf der GPU mit Deutsch, Englisch und Türkisch. |
| Modellvergleich | In der Betreiberansicht vergleicht ein bestätigter Auftrag Qwen 2.5 Instruct mit 1,5 und 0,5 Milliarden Parametern an denselben sieben synthetischen Fällen. Zwei Fälle betreffen simulierte Werkzeugwahl und die Auswertung einer vorgegebenen Antwort. Die Messung umfasst die Generierung ohne Laden der Gewichte. Die Ergebnisse eignen sich für den direkten Modellvergleich. Sie sagen wenig über die Erfolgsquote des gesamten Agenten aus. |

Für Sprache und Texterkennung gilt pro Auftrag eine Datei bis 1.400.000 Byte. Die Cloud hängt nur den erkannten Text mit maximal 16.000 Zeichen an den Nachrichtenentwurf an. Reguläre Uploads lösen keine Modal-Aufträge aus.

## Budget und Aktivierung

Die Integration bleibt standardmäßig aus. Der Entwurf setzt keine Anbietereinstellungen. Die [Modal-Preise](https://modal.com/pricing) decken im Starter-Tarif Rechenzeit für Functions mit dem Monatsguthaben ab. Der [Workspace-Etat und das Netto-Ausgabenlimit](https://modal.com/docs/guide/budgets) sind getrennt. Nur der Anbieter kann die tatsächliche Zuzahlung begrenzen. Eine lokale Kostenschätzung allein kann das nicht leisten.

1. Einen ausschließlich für diese Aufträge verwendeten Starter-Workspace und eine gemeinsame Cloud-Datenbank für alle Replikate nutzen. In Modal unter **Usage & Billing** das monatliche Nutzungslimit vor Guthaben auf maximal 30 USD und das **Spend Limit** nach Guthaben auf **0 USD** setzen und die wirksamen Werte bestätigen. Bei fehlender Null-Sperre bleibt die Integration aus. Falls andere Ressourcen, insbesondere kostenpflichtige Volumes, vorhanden sind, diese getrennt berücksichtigen. Volume-Kosten können laut Modal auch nach einer Ausgabensperre weiterlaufen.
2. Erst nach Einrichtung der Kostensperren und separater Freigabe für einen späteren Rollout die Worker aus dem Repository-Stamm mit der Modal-CLI und lokal installiertem FastAPI bereitstellen. Einstiegspunkt ist `services/modal/worker.py`. Schon das Erstellen der Images kann Guthaben beanspruchen. Das Repository stellt die Worker nicht per CI bereit. Die Modellgewichte werden beim Imagebau geladen. Im laufenden Auftrag sind Netzwerkzugriffe der Worker gesperrt.
3. Einen [Proxy-Token](https://modal.com/docs/guide/webhook-proxy-auth) nur im Cloud-Dienst hinterlegen. Die drei geschützten URLs müssen dem Muster `https://<source>--lukas-{text,embed,media}.modal.run` entsprechen. Der Teil vor dem doppelten Bindestrich enthält gegebenenfalls das Umgebungssuffix. An die App gehen keine Schlüssel. Keine Modal-Zugangstoken mit Verwaltungsrechten im Laufzeitdienst verwenden.
4. Nach Abschluss der Erstellung und Verbuchung aller Vorleistungen das verbliebene Starter-Guthaben für den tatsächlichen Abrechnungszeitraum in Modal ablesen. Ein Betreiber hinterlegt die Bestätigung über [confirm-cycle.sql](confirm-cycle.sql) direkt in der Cloud-Datenbank. Der Starter-Tarif bietet dem Dienst keine automatische Bestätigung der Kontoeinstellungen. Bei unklaren Werten keine Bestätigung eintragen. Das Guthaben höchstens in Höhe des kleineren Betrags aus verbleibendem Gratisguthaben und freiem Nutzungslimit ansetzen. Inzwischen angefallene, noch offene Kosten abziehen.
5. Die vier Servervariablen setzen. Nutzer können danach in den iPhone-Einstellungen unter **Optionale Verarbeitung mit Modal** je Aufgabe zustimmen und die Freigabe wieder entziehen. Gastkonten, gestoppte Konten und Nutzer mit eigenen Modellschlüsseln sind für Kundendaten ausgeschlossen. Im Store-Betrieb gilt zusätzlich die bestehende KI-Freigabe. Der private Betreiberzugang ist für den synthetischen Vergleich erforderlich.

| Cloud-Variable | Wert |
| --- | --- |
| `LUKAS_MODAL_MODE` | Nur `credits-only` erlaubt Anfragen. Jeder andere Wert deaktiviert Modal. |
| `LUKAS_MODAL_SOURCE` | Gemeinsames Präfix der drei Modal-URLs aus Schritt 3 |
| `LUKAS_MODAL_KEY` | ID des Proxy-Tokens als Secret |
| `LUKAS_MODAL_SECRET` | Geheimnis des Proxy-Tokens als Secret |

Bei abgelaufener Bestätigung bleibt die Finanzierung gesperrt, bis das neue Guthaben im Anbieter-Dashboard bestätigt wurde. Pro Zeitraum ist nur eine Bestätigung möglich. Dienstneustarts, ein geändertes URL-Präfix oder das Löschen eines Kontos erzeugen kein neues Budget. Für einen sofortigen Stopp aller Replikate den aktuellen Zeitraum widerrufen und bei Bedarf den Proxy-Token beim Anbieter deaktivieren.

```sql
UPDATE cloud.modal_cycles SET revoked_at=clock_timestamp()
 WHERE starts<=clock_timestamp() AND ends>clock_timestamp() AND revoked_at IS NULL;
```

## Abrechnung

Der Dienst reserviert vor dem Senden unter einer gemeinsamen PostgreSQL-Sperre. Er begrenzt sowohl den tatsächlichen Modal-Zeitraum als auch den UTC-Kalendermonat auf je 30 Millionen Mikro-US-Dollar. Vier Minuten vor beiden Grenzen pausiert die Aufnahme. Alle Nutzer, Modellvergleiche und Replikate teilen diesen Betrag. Das [Abo-Budget](../../docs/flexible-pool.md), dessen Puffer und das Betreiberbudget für Railway-PCs bleiben getrennt.

Die Kalkulation nimmt pro GPU-Auftrag 180 Sekunden mit T4, zwei physischen CPU-Kernen und 8 GiB Arbeitsspeicher an. Für die Indexierung sind es 60 Sekunden mit einem physischen Kern und 2 GiB. Die Beträge enthalten den Faktor 1,15 für die [EWR-Region](https://modal.com/docs/guide/region-selection). Die Annahmen enthalten Reserve für Kaltstart und Nachlauf. Bei Änderungen der Worker oder Anbieterpreise müssen die Beträge in `services/cloud/src/modal-budget.ts` angepasst werden.

Die Ansicht unter **Betreiber** zeigt die reservierten Obergrenzen. Kurze Aufträge können deutlich weniger kosten. Der Dienst gibt Beträge auch bei erfolgreicher Antwort oder Verbindungsabbruch nicht auf Grundlage einer Laufzeitmeldung des Workers frei. Dadurch kann Guthaben ungenutzt bleiben. Eine verloren gegangene Antwort löst keinen kostenpflichtigen Zweitversuch aus. Ohne verfügbare Modal-Route bleiben bestehende Funktionen bei ihrem bisherigen Ablauf mit den bisherigen Tarifgrenzen. Die neuen Datei- und Vergleichsfunktionen haben keinen kostenpflichtigen Ersatz.

## Datenverarbeitung

Der Cloud-Dienst versendet synchron über `eu-west` an Container in `eu` und begrenzt die Anfragen einschließlich JSON auf 1.950.000 Byte. Er sendet weder Kontokennung noch Dateinamen oder Zugangsdaten an das Modell. Die Einwilligung ist je Funktion und Serverquelle gebunden. Die Ausgabe des Workers wird auf Form und Länge begrenzt. Die Datenbank speichert in den Budgetbelegen keine Nutztexte, Audiodateien oder Bilder. Nur die aggregierten synthetischen Vergleichswerte werden für die Betreiberansicht aufbewahrt.

[Modal dokumentiert US-Speicherung für technische Protokolle und bestimmte Plattformdaten](https://modal.com/docs/guide/data-residency). Der Worker unterdrückt Ausgaben der Inferenzprozesse und liefert bei Fehlern eine feste Antwort. Die Regionswahl allein garantiert keine vollständige EU-Datenhaltung. Für Konten mit entsprechenden Anforderungen die externe Verarbeitung deaktiviert lassen.
