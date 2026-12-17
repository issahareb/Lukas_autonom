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

## Optional team reservations

The chat and server turn dispatchers can reserve all explicit `ask_subagent`
calls in one model round before the first tool runs. Deploy `lib/lukas-core/spend.sql`
and `lib/lukas-core/delegation-budget.sql` on a dedicated instance. Provide an
active `LUKAS_SPEND_ACCOUNT` with verified maximum request charges for its permitted
routes. Set `LUKAS_SUBAGENT_RESERVE_MICROUSD` to an integer allowance for each
delegation, including its full sequence of attempts. An invalid configuration
stops that batch. Leaving it unset keeps the existing serial execution.

The account is locked for the total reservation in one atomic statement.
Each helper has its own cap. The shared model client consumes the configured
maximum before each call. Finishing the batch returns only the amount not
used for attempts. After a crash an operator must reconcile holds and actual
provider charges before releasing any funds. Neither model answers nor callers
can refund a failed inference.

Groups are limited to three concurrent built-in readers per batch. Classification
uses the entire allowed tool set. A shell, a database-defined agent, an
unrecognised role or a write is a barrier. This is not a distributed queue.
Keep separate machines or isolated containers for shell jobs from different
requests. The limits do not cover direct third-party API usage, external
infrastructure, dynamically created future plans or several tenants sharing
one account. Run the new PostgreSQL CI checks on a private test server.

A repair chain (`fix_error`) reserves three separate slots for diagnosis,
implementation and review. The same rule applies through `mcp_call` and to
standalone self-healing runs. In a mixed batch the reservation covers all
direct helpers and all three stages of every repair before any helper starts.
A rejected action leaves its unused slots available after the batch drains.
Custom helpers cannot invoke delegation or discovery wrappers, including
through a tool list stored before this restriction was introduced.

## Reviewed goals

See [GOAL-PLANNER.md](GOAL-PLANNER.md) for the opt-in task and project ceilings, prerequisite evidence and deployment boundaries.
