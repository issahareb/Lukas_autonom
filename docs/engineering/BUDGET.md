# Ausgabenkontrolle im gemeinsamen Modellclient

Stand 16.12.2026. Nur in einer isolierten Testdatenbank aktiviert. Keine Freigabe für bezahlte Aufrufe.

## Verhalten

Der bestehende Tageszähler summiert Tokens nach dem Aufruf. Bei gesetztem `LUKAS_SPEND_ACCOUNT` reserviert `callLukasModel` zusätzlich vor jedem konkreten Provider-Versuch dessen gesamten freigegebenen Maximalbetrag. Das gilt auch für eine Ausweichroute, eine Abschlussrunde oder einen separaten Prüfer, soweit diese den gemeinsamen Client verwenden. Die OpenAI-SDK-Wiederholungen werden bei aktiver Reservierung für diesen Aufruf auf null gesetzt.

Das Konto liegt in der Datenbank der Instanz. Es kennt einen absoluten Gesamtbetrag in Millionstel US-Dollar, einen reservierten Betrag, einen Ablaufzeitpunkt und eine explizite Aktivierung. Pro Anbieter und Modell muss eine Route mit maximaler Ausgabe in Tokens und verbindlichem Höchstbetrag pro Anfrage hinterlegt sein. Ein lokaler Modelladapter kann auf einen kostenpflichtigen Vermittler zeigen und braucht deshalb bei aktivierter Kontrolle ebenfalls eine zugelassene Route.

Die bedingte Aktualisierung und der neue Buchungsbeleg sind eine SQL-Anweisung. Ein PostgreSQL-Fehler, fehlende Route, zu großes Ausgabelimit, abgelaufenes Konto oder zu wenig Guthaben verhindert den Versand. Eine leere Kontokennung ist ungültig. Ganz ohne Umgebungsvariable bleibt das bisherige Verhalten erhalten. Bei einem Abbruch nach der Buchung bleibt der Betrag gesperrt. Es gibt keine automatische Erstattung oder Budgeterneuerung.

## Nachweis

```sh
python3 -B artifacts/api-server/bench/paw/check_budget.py
```

PAW_PG_BIN verweist auf das lokale PostgreSQL-Binärverzeichnis. Der Test erzeugt und migriert einen separaten Cluster auf einem privaten Unix-Socket. Die Modell-API ist ein lokaler HTTP-Testdienst. Das Konto ist mit 100 Testeinheiten und die Route mit zehn Einheiten pro Anfrage konfiguriert. Ein absichtlich fehlgeschlagener HTTP-Aufruf behielt seine Reservierung. Von 48 gleichzeitig gestarteten Reservierungen gelangen neun. Die Datenbank enthielt zehn Buchungen und 100 reservierte Einheiten. Ein weiterer Aufruf erreichte den Testdienst nicht. Geprüft wurden außerdem deaktiviertes und abgelaufenes Konto, leere Konfiguration, unbekannte Route, überhöhte Tokenanforderung und Rollback bei erzwungenem Buchungsfehler.

## Grenzen vor einer Freigabe

- [spend.sql](../../lib/lukas-core/spend.sql) ist ein separates, unbefülltes Schema. Keine automatische Änderung vorhandener Instanzen. Konto und Routen kommen ausschließlich aus vertrauenswürdiger Administration. Für den Betrieb getrennte Datenbankrollen und Beschränkung der Schreibrechte prüfen.
- Der Test belegt eine Obergrenze für Reservierungen. Die tatsächliche Rechnung bleibt nur dann darunter, wenn die hinterlegte Obergrenze den gesamten teuersten zulässigen Request einschließlich Eingabe, Ausgabe, Reasoning, Cache, Zuschlägen und Anbieterwiederholungen abdeckt. Vor Freigabe Anbietergrenzen und Tarife prüfen und Höchstbeträge unabhängig absichern. Eine Schätzung durchschnittlicher Tokens genügt nicht.
- Ein Konto umfasst nur Prozesse mit derselben Konfiguration und Datenbank. Die Implementierung trennt keine Kunden innerhalb eines gemeinsam genutzten Kontos. Direkte SDK-Aufrufe außerhalb von callLukasModel, externe Bewertungssoftware, Servermiete und sonstige Dienste sind nicht erfasst. Der offizielle Richter bleibt gesperrt.
