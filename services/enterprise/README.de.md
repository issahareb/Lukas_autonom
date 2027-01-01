# L.U.K.A.S. Enterprise

[English](README.en.md) · [Prüfanleitung](../../docs/engineering/INDEPENDENT-REVIEW.md)

Diese isolierte Instanz verwendet den vorhandenen L.U.K.A.S.-Modellclient, das Modellrouting, die Provider-Auswahl und die Verbrauchsmessung. Die private Erinnerung des persönlichen Lukas bleibt getrennt. Datenquellen werden lesend genutzt. ClickUp-Aufgaben benötigen eine ausdrückliche Freigabe. Der Dienst liegt in `main` (`services/enterprise`), baut auf `@workspace/lukas-core` auf und wird als eigener Railway-Dienst mit eigener Datenbank betrieben. Pro Organisation ist eine eigene Installation vorgesehen.

**Reguläre Installation.** Neue Konten einschließlich Inhaber und Entra-Nutzer sind unbefristet. Bisherige Fristen bleiben beim Neustart erhalten. Unter **Team → Frist aufheben** kann der Inhaber jedes noch gültige reguläre Konto einzeln umstellen. Dies gilt nicht für deaktivierte oder abgelaufene Konten, Testschlüssel oder Demo-Installationen. Ein Wechsel des Bootstrap-Schlüssels setzt im Schlüsselbetrieb die Frist des Inhabers entsprechend dem Modus neu.

**Demo.** `ENTERPRISE_MODE=demo` aktiviert die öffentlichen Browserdemos und die Laufzeit von 14 Tagen für neue reguläre Konten. Der Railway-Dienst `lukas-enterprise-demo` und seine Standarddomain laufen als Demo. Explizite Testschlüssel per API oder `ENTERPRISE_TRIAL_SHA256` gelten in beiden Modi 48 Stunden ab dem ersten erfolgreichen `GET /api/state`.

## Enterprise ausprobieren

- [Nordlicht Studio](https://lukas-enterprise-demo-production.up.railway.app/demo) simuliert eine Firma mit Team, Agenten und Gruppen. Probiere das Hotelangebot aus und prüfe es anhand der Dokumente. Die Freigabe bietet den Entwurf zum Download an. Es erfolgt kein Versand. Unter **Wissen → Firmendaten herunterladen** erhältst du das fiktive Team und die fünf Originaldokumente als Markdown. Importiere die Datei im eigenen Testbereich oder unter Firmenwissen in einer getrennten Installation, um denselben Fall mit einem Modell zu bearbeiten. Eigene Ergänzungen, Chats und Schlüssel bleiben beim Export außen vor.
- [Eigene Testdaten](https://lukas-enterprise-demo-production.up.railway.app/demo/own) erlaubt öffentliche oder anonymisierte Texte, TXT-, Markdown- und CSV-Dateien bis 24 KB. Die lokale Suche benötigt keinen Schlüssel. Optional kannst du einen beschränkten Testschlüssel für xAI oder OpenAI und eine kompatible Modell-ID eintragen. Du prüfst die Auszüge vor jeder kostenpflichtigen Anfrage. Der Browser kontaktiert den Anbieter direkt. Browserbeschränkungen oder Modellparameter können Antworten verhindern. Die Datenschutzregeln des Anbieters gelten.

Neuladen leert beide Testbereiche einschließlich des Schlüssels. Beide funktionieren ohne Anmeldung und ohne Zugriff auf die Enterprise-Datenbank. Für echte Konten, Zusammenarbeit, Agentenausführung und Integrationen nutze eine getrennte Installation mit eigenen Testdaten.

## Docker Compose

Verwende Docker Desktop auf Windows (Linux-Container) oder macOS, auf Linux die Docker Engine mit Compose ab v2.24.4. Starte die [reguläre Installation](../../compose.enterprise.yaml) im Hauptverzeichnis des Repositorys und lies den Inhaberschlüssel privat aus.

```sh
docker compose -f compose.enterprise.yaml up --build --wait
docker compose -f compose.enterprise.yaml exec enterprise cat /keys/owner
```

Öffne [Enterprise](http://127.0.0.1:8081). Für Modelle und Anbieter kannst du eine private Datei `.env.enterprise` erstellen und den Startbefehl wiederholen. Standardmäßig ist kein Anbieter aktiv. Mit `docker compose -f compose.enterprise.yaml down` stoppst du die Installation. Bewahre alle drei Volumes auf und sichere Datenbank und Schlüssel getrennt. Teile die Schlüsselausgabe nie.

Für die [isolierte Demo](../../compose.demo.yaml) mit [Beispielfirma](http://127.0.0.1:8082/demo) oder [eigenen Daten](http://127.0.0.1:8082/demo/own) gilt folgender Befehl.

```sh
docker compose -p lukas-enterprise-demo -f compose.enterprise.yaml -f compose.demo.yaml up --build --wait
```

Ersetze für den Inhaberschlüssel der [Demo-Anmeldung](http://127.0.0.1:8082) den Teil `up --build --wait` durch `exec enterprise cat /keys/owner` und zum Stoppen durch `down`. Die Demo ignoriert `.env.enterprise`. Verwende nie das reguläre Projekt oder seine Volumes für eine Demo. Beide Dienste sind nur lokal erreichbar. [Personal](../../docker-compose.yml) läuft separat. HTTPS, externe Dienste, SSO und Modelle müssen gesondert eingerichtet werden.

## Mitarbeiterpanel

Mit `ENTERPRISE_PANEL_ORIGINS` kannst du ein
[Panel für Vorgänge](../../docs/engineering/EMPLOYEE-PANEL.md) in der internen
Anwendung einbetten. Mitarbeitende prüfen die Daten und das Modell in Enterprise
und entscheiden, ob sie die Antwort neben dem Vorgang anzeigen. Die Funktion
ist standardmäßig aus und in der öffentlichen Demo gesperrt.

## Private Entwicklung

Die [Entwicklungsumgebung](../../docs/engineering/RAILWAY-DEVELOPMENT.md) verwendet ein gesondertes Railway-Projekt und ist standardmäßig deaktiviert. Der Inhaber und explizit zugelassene Nutzer können Prototypen mit synthetischen Daten erstellen, die Browsertests prüfen und die abgenommene Version herunterladen. Testkonten mit 48 Stunden Laufzeit sind ausgeschlossen. Die Modellregeln und Nutzerlimits bleiben wirksam. Auf dem Smartphone heißt der Bereich **Studio**.

## Kontolimit

Ohne `ENTERPRISE_ACCOUNT_LIMIT` oder mit `unlimited` gibt es keine feste
Kontogrenze. Wer die bisherige Grenze behalten möchte, setzt vor dem Update
`ENTERPRISE_ACCOUNT_LIMIT=11` auf allen Replikaten. Zulässig sind positive
ganze Zahlen. Ungültige Werte verhindern den Start. Für die Geschäftsführung
ist ein Platz reserviert. Aktive Konten zählen bis zum Ablauf, aktive
48-Stunden-Einladungen bereits vor der ersten Anmeldung. Das Teamfenster zeigt
die Belegung. Ein belegter letzter Platz blockiert neue Konten und
Reaktivierungen mit HTTP 409. Ein neuer Start mit einer zusätzlichen
`ENTERPRISE_TRIAL_SHA256`-Einladung benötigt ebenfalls Platz.

Ein niedrigeres Limit löscht oder sperrt niemanden. Änderungen an Rechten und
Deaktivierungen bleiben möglich. Pro Person und Tag gilt `ENTERPRISE_RUNS_PER_USER_DAY` (10), für die
Installation `ENTERPRISE_RUNS_PER_DAY` (40) und für parallele Starts
`ENTERPRISE_PARALLEL_RUNS` (3). Nur positive ganze Zahlen setzen, auf allen
Replikaten identisch. Demos erlauben nur niedrigere Grenzen. Gruppenbeiträge
und Prüfaufträge zählen einzeln. Der Parallelzähler erfasst laufende Starts der
letzten drei Minuten auch über Mitternacht. Für lange Jobs ist er keine harte
Obergrenze. Vor einer Erhöhung das Kostenlimit beim Anbieter einrichten. Die Zahl der Konten sagt nichts über
den geprüften Durchsatz aus.

## Rollen
- **Geschäftsführung**: alle Konten, Wissen, Plugins, Modelle und das gesamte Audit.
- **Admin**: legt Mitarbeiterkonten an, ändert deren Agentenrechte, Slack-ID und Aktiv-Status. Nur Agenten, die der Admin selbst hat; keine Admins oder Geschäftsführung anlegen oder ändern, niemanden zum Admin machen. Wissensimport bleibt bei der Geschäftsführung.
- **Mitarbeiter**: arbeitet mit den freigegebenen Agenten und sieht nur eigene Aufträge.

## Geführte Demo
Pro Interessent eine eigene Demo-Instanz mit eigener Datenbank und nur Testdokumenten. Als Geschäftsführung anmelden (Bootstrap-Schlüssel), unter „Team & Berechtigungen“ ein Mitarbeiterkonto mit 48-Stunden-Laufzeit anlegen und den angezeigten Schlüssel privat weitergeben. Verwende einen gesonderten Testnutzer zur Vorbereitung, damit die Laufzeit des Gastschlüssels noch nicht beginnt.

## Kundenauswahl vor dem ersten Start

Eine isolierte Standardinstanz pro Organisation verwenden. Hosting und Modellabrechnung getrennt vereinbaren. Hosting über Hareb Digital ist auf Anfrage möglich. Alternativ betreibt der Kunde die Installation selbst. Bei Docker die folgenden Werte in der privaten Datei `.env.enterprise` im Projektstamm setzen, bevor der Dienst startet.

```dotenv
ENTERPRISE_ENABLED_PLUGINS=none
ENTERPRISE_KEY_PROVIDERS=none
```

- Ohne externe Plugins bleibt die interne Wissenssuche mit vorhandenen Dokumentrechten nutzbar. Nur genehmigte Kategorien eintragen, etwa `mail,teams`. Erlaubte Werte sind `mail` (IMAP oder Graph), `project` (ClickUp oder Graph), `meeting` (Fathom), `mcp` (externe Server), `slack` und `teams`. Die Freigabe einer Kategorie ersetzt keine Prüfung des Zielservers. Nur genehmigte Endpunkte und Konten hinterlegen.
- Für persönliche Schlüssel zum Beispiel `ENTERPRISE_KEY_PROVIDERS=openai,anthropic` setzen. Auch `google` ist möglich. Der Nutzer verbindet seinen Schlüssel unter Plugins, die Geschäftsführung prüft das Modell und der Nutzer wählt es pro Agent. Die Modellliste bestätigt kein Guthaben. Bei rein persönlichen Schlüsseln in einer neuen Instanz zentrale Modellvariablen und Betreiberzugänge leer lassen. Automatik und Funktionen mit zentralem Modell benötigen eine eigene Konfiguration.
- Für einen lokalen Test Ollama starten, `ollama pull qwen3:4b` ausführen und `ENTERPRISE_ALLOWED_MODELS=local:qwen3:4b` setzen. Für den direkten Betrieb auf demselben Rechner `LUKAS_LOCAL_BASE_URL=http://127.0.0.1:11434/v1` verwenden. Bei Docker Desktop die Erreichbarkeit von `host.docker.internal` prüfen. Keinen öffentlichen Port öffnen. Bei aktiver Routenrichtlinie ist außerhalb des Loopbacks HTTPS erforderlich. [Weitere Hinweise](../../docs/local-models.md).
- Beide Listen vor dem ersten Kundenstart explizit setzen. Ohne die Variablen gelten zur Kompatibilität die bisherigen Möglichkeiten. Nach Änderungen den Dienst neu erstellen und gesperrte sowie erlaubte Zugriffe testen. Gesperrte Schlüssel werden nicht automatisch gelöscht. Vor Widerruf laufende Aufträge beenden, getrennt gespeicherte Geheimnisse entfernen und beim Anbieter widerrufen.
- Betreiberzugänge, SSO, andere Anwendungen, öffentliche Demos und Telefonie separat prüfen. Diese beiden Listen steuern die genannten Enterprise-Verbindungen. Vor dem Einsatz mit Kundendaten die Freigabe, Datenwege, Löschfristen und tatsächlichen Empfänger je Modul dokumentieren. Test ohne externe Daten mit `node --import tsx services/enterprise/access-policy.test.mjs`.

### Modellliste ändern

Nach dem Neustart gelten die aktuell konfigurierten Basismodelle. Ist die
gespeicherte Wahl entfallen, pausiert die Anfrage, bis der Mitarbeiter ein
verfügbares Modell oder **Automatisch** auswählt. Prüfe alle Gruppenmitglieder.
Frühere Startwerte erteilen keine Freigabe. Zusätzliche Katalogmodelle benötigen
einen aktiven OpenAI-Zugang, einen gültigen Katalogeintrag und einen erfolgreich
protokollierten Modelltest mit Freigabe der Geschäftsführung. Ein fehlgeschlagener
Test der aktuellen Bereitstellung hat Vorrang. Der bewusst gestartete Modelltest
kann kostenpflichtig sein. Der Neustart startet keinen solchen Test.

Für rein lokale Modellnutzung setze zusätzlich `ENTERPRISE_KEY_PROVIDERS=none`,
entferne externe Modelle aus **beiden** Modelllisten und entferne ungenutzte
Anbieterschlüssel. Beende offene Arbeit vor der Umstellung. Prüfe nach dem
Neustart Modellauswahl, Integrationen und andere externe Dienste getrennt.
[Englische Betriebsanleitung](OPERATIONS.md#model-change-and-testing)

## Inbetriebnahme
Node 22+, eigene leere PostgreSQL-Datenbank. Niemals die produktive L.U.K.A.S.-Datenbank verwenden. Grundkonfiguration über Umgebungsvariablen. Persönliche Verbindungen werden unter Plugins eingerichtet.
- `DATABASE_URL` (dedizierte Datenbank), `ENTERPRISE_ISOLATED_DB=true`
- `ENTERPRISE_BOOTSTRAP_TOKEN`: zufälliger Zugangsschlüssel mit mindestens 32 Zeichen, nur privat übermitteln.
- `ENTERPRISE_ALLOWED_MODELS=openai:gpt-4.1-mini` (Beispiel; nur wirklich verfügbare Modell-IDs eintragen); Provider-Variablen gemäß bestehendem Modellclient.
- `ENTERPRISE_PUBLIC_REFERENCES=true`: optionale öffentliche Referenzdokumente aus diesem Repository (`docs/`); ausdrücklich keine Kundendaten.
- `SLACK_SIGNING_SECRET`, `SLACK_TEAM_ID`, optional `SLACK_APP_ID`; Slack-App aus Manifest installieren und Mitglieds-IDs im Team-Dashboard zuordnen.
- IMAP: `ENTERPRISE_IMAP_HOST`, `ENTERPRISE_IMAP_USER`, `ENTERPRISE_IMAP_PASSWORD`. Ausschließlich ein dediziertes Testpostfach freigeben.
- ClickUp: `ENTERPRISE_CLICKUP_TOKEN`, `ENTERPRISE_CLICKUP_LIST_IDS` (Komma-getrennt).
- Fathom: `ENTERPRISE_FATHOM_KEY`, `ENTERPRISE_FATHOM_MEETING_IDS` (Komma-getrennt, nur explizit freigegebene Aufzeichnungen).

### Anmeldung über Microsoft Entra ID (optional)
Ist Entra konfiguriert, gibt es keine Schlüsselanmeldung mehr. Wer sich anmeldet, braucht ein aktives Konto, dem seine Entra-Objekt-ID zugeordnet ist; der Mandant muss passen. Ablauf: OpenID Connect, Authorization Code mit PKCE, Nonce und einmaligem Zustand. Die Sitzung liegt als Hash in der Datenbank, im Browser als `__Host-`-Cookie (HttpOnly, Secure, SameSite=Strict, 12 Stunden). Schreibende Anfragen brauchen zusätzlich den Kopf `x-lukas-request`. Deaktivieren beendet die Sitzung sofort.
- App-Registrierung in Entra: Web-Plattform, Umleitungs-URI `https://<dein-host>/oidc/callback`, ein Client-Geheimnis.
- `ENTERPRISE_ENTRA_TENANT` (Verzeichnis-ID), `ENTERPRISE_ENTRA_CLIENT` (Anwendungs-ID), `ENTERPRISE_ENTRA_SECRET`, `ENTERPRISE_ENTRA_OWNER` (Objekt-ID der Geschäftsführung), `ENTERPRISE_URL` (https-Ursprung ohne Pfad). Fehlt eins davon, startet der Dienst nicht.
- Neue Konten legt die Geschäftsführung mit der Entra-Objekt-ID an (Entra → Benutzer → Übersicht). Es wird kein Schlüssel ausgegeben. Der 48-Stunden-Testzugang und `ENTERPRISE_TRIAL_SHA256` gibt es nur mit Schlüsselanmeldung.
- Wird Entra wieder abgeschaltet, gilt der Bootstrap-Schlüssel, und alle Entra-Sitzungen werden beim Start verworfen.

### Freigaben (Schreibaktionen)

Der Projekt-Agent kann eine neue ClickUp-Aufgabe nur **vorschlagen** (`propose_clickup_task`, höchstens ein Vorschlag pro Auftrag, nur in Listen aus `ENTERPRISE_CLICKUP_LIST_IDS`). Der Vorschlag erscheint unter *Freigaben*; ausgeführt wird er erst, wenn die Person, die ihn veranlasst hat, ihn bestätigt. Die Geschäftsführung kann ablehnen, aber nicht für andere ausführen. Vor der Ausführung werden Rechte und Liste erneut geprüft.

Die Ausführung läuft über das Aktionsbuch aus dem gemeinsamen Kern (`lib/lukas-core/src/agent/action-ledger.ts`), dasselbe wie im Einzelbetrieb: erst reservieren, dann ausführen, dann abschließen (`erfolgreich`, `fehlgeschlagen`, `unklar`). Bricht die Verbindung nach dem Absenden ab oder antwortet ClickUp mit 5xx, gilt die Aktion als `unklar`; dieselbe Aufgabe bleibt gesperrt, bis die Geschäftsführung sie nach Prüfung in ClickUp als geklärt markiert. Ist das Aktionsbuch nicht erreichbar, wird nichts ausgeführt. Reservierungen eines abgebrochenen Prozesses werden beim Start zu `unklar`. Jeder Schritt steht im Audit (`action_proposed`, `action_run`, `action_rejected`, `action_resolved`). Geprüft in `actions.test.mjs` und `sso-server.test.mjs`.

### Sicherung
`services/enterprise/backup.mjs` ist ein Betreiberwerkzeug, das der Webserver nie lädt. Es erstellt einen `pg_dump`, verschlüsselt ihn mit AES-256-GCM (Datenbank und Sicherungs-ID sind gebunden) und führt einen Katalog mit Größe und SHA-256.
- Umgebung: `DATABASE_URL`, `ENTERPRISE_ISOLATED_DB=true`, `ENTERPRISE_BACKUP_DIR` (absolut, `chmod 700`), `ENTERPRISE_BACKUP_KEY` (32 Byte hex, nicht der Plugin-Schlüssel, getrennt von den Sicherungen aufbewahren), optional `ENTERPRISE_BACKUP_KEEP` (Standard 14). `pg_dump`/`pg_restore` in genau der Hauptversion des Servers; ein anderes Verzeichnis gibt `ENTERPRISE_PG_BIN` an (z. B. `/usr/lib/postgresql/16/bin`).
- `create` legt eine Sicherung an, `verify <id>` entschlüsselt und prüft sie mit `pg_restore --list`, `drill <id>` spielt sie in eine Wegwerf-Datenbank zurück und zählt Konten, Dokumente und Audit, `list` zeigt den Katalog.
- Täglich zum Beispiel per cron: `15 3 * * * node services/enterprise/backup.mjs create`, wöchentlich `drill` auf die neueste ID. Die Geschäftsführung sieht unter Mission Control, wann zuletzt gesichert, geprüft und zurückgespielt wurde; älter als 26 Stunden wird rot.
- Ohne Schlüssel ist keine Sicherung lesbar. Wer den Schlüssel verliert, verliert die Sicherungen.
- Bei vollständigem Verlust der Quelldatenbank ermöglicht [die Offline-Wiederherstellung](../../docs/engineering/OFFLINE-RECOVERY.md) eine getrennte, gesperrte Prüfkopie.

Start: `npm ci --include=dev`, `node services/enterprise/build.mjs`, `npm run db:deploy`, `node services/enterprise/server.mjs`. Railway verwendet den separaten Dockerfile. Mac mini: dieselben Befehle mit eigenem PostgreSQL, optional lokalem OpenAI-kompatiblen Modellserver und `launchd` für den Prozess. TLS über Reverse-Proxy bzw. privaten VPN-Zugang, Backups, Firewall und Neustarttests gehören zur Übergabe. On-prem-Modellpfade müssen explizit in die Allowlist; kein stiller Provider-Fallback.

## Testablauf
Owner anmelden; persönliche Mitarbeiterkonten anlegen; Wissensrechte und Agentenrechte vergeben; echte Markdown-Datei importieren; Modellaufträge ausführen; Verbrauch und Audit einsehen. Mitarbeiter mit unterschiedlichen Rechten anmelden und Zugriffsverweigerung überprüfen. Slack `/lukas help`, dann `/lukas knowledge <Frage>`; Antworten sind nur für den ausführenden Nutzer sichtbar. Quellenstatus zeigt Konfiguration, nicht verifizierte Erreichbarkeit. Ohne externe Zugangsdaten bleiben Anschlüsse inaktiv.

Obsidian: manuell im Web importieren oder `ENTERPRISE_URL=... ENTERPRISE_OWNER_TOKEN=... node services/enterprise/import-vault.mjs /pfad/zum/vault`. Importiert echte Markdown-Dateien als getrennte Quellen, standardmäßig nur für Owner. Kein automatischer Löschabgleich.

## Grenzen
Grenzen der Kontoverwaltung und Integrationen umfassen persönliche zufällige Schlüssel oder Entra-Anmeldung ohne Gruppenabgleich (Konten werden einzeln zugeordnet), optionales Kontolimit, eine Organisation, eine explizit freigegebene Mailbox je Nutzer, als einzige Schreibaktion das Anlegen einer ClickUp-Aufgabe nach Freigabe (siehe Freigaben), begrenzte Quellenabfragen und Modellrunden. Skills werden als persönliche Textanweisungen installiert. API-Zugänge und Slack-Installation sind notwendige Voraussetzungen für echte externe Integrationstests. Mac-Dauerbetrieb muss auf der Zielhardware getestet werden. Kein Zugriff auf produktive Konten oder private Erinnerungen. Der Gesamtverbrauch pro Aufgabe wird anhand der Provider-Nutzung erfasst, unbekannte Usage bleibt null. Dokumentänderungen verwerfen davon abhängige Kontexte. Rechteentzug betrifft den jeweiligen Benutzer.

## Gruppen, Skills und Integrationen

Der Webclient und Slack verwenden dieselben Freigaben. Unter Agenten einen Agenten wählen und das Modell festlegen. Pro Person und Agent bleibt die Wahl erhalten. Im Gruppenchat zwei bis vier Agenten in der gewünschten Reihenfolge auswählen. Jede Antwort verbraucht einen Auftrag. Die Agenten sehen den gemeinsamen Verlauf dieser Gruppe und die bisherigen Beiträge, keine separaten Einzelchats. Der letzte Agent fasst zusammen. Gruppen sind je Person, Kanal und Reihenfolge getrennt. Bis zu 24 Nachrichten je Verlauf bleiben gespeichert, die letzten sechs stehen beim nächsten Modellaufruf im Kontext. Die Anzeige lädt bis zu 100 eigene Webnachrichten.

Der Agent Builder erstellt persönliche Arbeitsprofile für vorhandene Agenten. Im Installer eine SKILL.md auswählen oder Anweisungen einfügen, Zielagent und Inhalt prüfen und installieren. Die Aktivierung erfolgt gesondert. Ein aktives Profil pro Agent. Keine Skripte, Dateianhänge oder automatischen zusätzlichen Rechte. Die Anweisungen erreichen den gewählten Modellanbieter.

Für OAuth-pflichtige Postfächer ist ein separater OAuth-Adapter erforderlich. Bei IMAP ein persönliches freigegebenes Testpostfach mit App-Passwort und IMAP über TLS (993) verwenden. Weitere zulässige Server nur durch den Betreiber in ENTERPRISE_MAIL_HOSTS freigeben. Die Mailansicht liest höchstens acht Treffer aus INBOX. Für ClickUp und Fathom werden die freigegebenen IDs geprüft, jeweils nur die erste Ergebnisseite. Kein Versand und keine Änderungen durch den Agenten; einzige Ausnahme ist die freigegebene ClickUp-Aufgabe (siehe Freigaben). Die UI speichert persönliche Verbindungen mit AES-256-GCM. ENTERPRISE_PLUGIN_KEY muss ein separater zufälliger 32-Byte-Schlüssel in Hex sein und darf bei der Rotation der Anmeldeschlüssel nicht ersetzt werden. Vor Schlüsselverlust die Verbindungen neu einrichten. Betreiberkonfiguration aus der Umgebung ist nur für den Owner verfügbar.

### Slack

1. Als Owner im Plugin Slack das Manifest herunterladen. Die Domain der installierten Demo im YAML prüfen.
2. In https://api.slack.com/apps die App aus dem Manifest im gewünschten Workspace erstellen und nach Freigabe installieren. Nur die Berechtigung commands ist erforderlich.
3. Workspace-ID, App-ID und Signing Secret im geschützten Pluginformular der Demo eintragen. Das Secret nicht per E-Mail oder im Chat weitergeben. Bei einem Workspace-Wechsel zuvor sämtliche Slack-Zuordnungen entfernen.
4. Unter Team die Slack-Mitglieds-ID dem persönlichen Testkonto zuweisen. Niemals einen externen Nutzer dem Owner zuordnen.
5. Mit /lukas help die Signatur und Zuordnung prüfen. Dann /lukas knowledge Welche Referenzen gibt es? und /lukas gruppe knowledge,analyst Fasse die Ergebnisse zusammen. Antworten werden als private Slack-Antworten ausgeliefert. Im Audit-Protokoll signed_help und slack_delivered kontrollieren.

### MCP

Bestehende externe MCP-Zugänge ohne Bindung an das geprüfte Ziel und solche mit geändertem Ziel erfordern eine erneute Verbindung. [Berechtigungen und Umstellung](../../docs/engineering/CONNECTOR-CONTRACTS.md)

Der interne MCP-Server über InMemoryTransport durchsucht ausschließlich freigegebene Dokumente, wenn sowohl MCP als auch Company Brain freigegeben sind. Zusätzliche externe Suchwerkzeuge als JSON-Liste in ENTERPRISE_MCP_SERVERS konfigurieren, etwa [{"name":"Katalog","url":"https://example.org/mcp","tool":"search","argument":"query"}]. Nur vorab geprüfte HTTPS-Endpunkte und tatsächliche Lesefunktionen auswählen. Eine Serverannotation allein ist keine Sicherheitsgarantie. Erst dann persönlichen Zugriffstoken unter Plugins hinterlegen. Streamable HTTP, Bearer-Authentifizierung und ein Lesewerkzeug mit genau einem erforderlichen Textparameter werden unterstützt. Keine automatische Werkzeugfreigabe. Beim Trennen einer externen Verbindung ist die interne Suche wieder verfügbar, sofern freigegeben.

### Betrieb und Prüfung

Der Docker-Start führt Migrationen und den Supervisor aus. Die automatische Railway-Prüfung arbeitet mit isolierten, lokalen Testantworten. Sie erhält keine Anbieterschlüssel. Sie prüft HTTP, Datenbank, Dokumentensuche, Workflow und Prüfschritte. [Betrieb und Grenzen](OPERATIONS.md#freigabe-und-rückkehr)

`ENTERPRISE_ADDITIONAL_MODELS` ergänzt die Modellliste. `ENTERPRISE_MODEL_CHECK` bezeichnet einen Satz gespeicherter Prüfergebnisse. Beim Start bleiben Modelle mit fehlgeschlagener Prüfung für diese Kennung gesperrt. Die Kennung allein startet keinen Test.

**Nur manuell und kostenpflichtig** lassen sich die konfigurierten, unterstützten OpenAI-Modelle mit `node services/enterprise/smoke.mjs --allow-paid` prüfen. Dafür eine eindeutige `ENTERPRISE_MODEL_CHECK`-Kennung setzen. Der Test reserviert jede Kombination aus Kennung und Modell einmal. Für eine erneute Prüfung eine neue Kennung verwenden. Die getrennte Live-Abnahme mit `node services/enterprise/acceptance.mjs --allow-paid` benötigt eine leere Abnahmedatenbank und Modellzugang. Keinen dieser Befehle in den automatischen Start aufnehmen.

Für den Integrationstest aus dem Repository-Stamm eine leere, separate PostgreSQL-Testdatenbank auf 127.0.0.1 verwenden. Nacheinander `npm ci`, `node services/enterprise/build.mjs`, `npm run db:deploy` und `node services/enterprise/regression.mjs` ausführen. Die Tests verwenden lokale Testantworten und synthetische Slack-Signaturen. Sie prüfen auch, dass Start und Neustart keine Modellanfragen an den konfigurierten Anbieter senden.

### Zeitlich begrenzte Demo
Unter Team lässt sich ein 48-Stunden-Zugang anlegen. Nur der erste erfolgreiche authentifizierte Abruf von GET /api/state startet die Frist. Vorher sind Agenten und Slack gesperrt. Abmelden, erneutes Anmelden, Sperren, Entsperren und Serverneustart verlängern den Zeitraum nicht. Die Frist beendet den Zugriff und ist keine automatische Datenlöschung.

Alternativ provisioniert ENTERPRISE_TRIAL_SHA256 einmalig einen Mitarbeiterzugang mit allen Demo-Agenten und ohne Verwaltungsrechte. Als Wert ausschließlich den SHA-256-Hash (64 kleine Hex-Zeichen) eines zufälligen 32-Byte-Schlüssels im Base64url-Textformat verwenden. ENTERPRISE_TRIAL_NAME ist optional. Ein vorhandener Hash reaktiviert kein gesperrtes oder abgelaufenes Konto. Neue Hashes ersetzen frühere Konten nicht. Zum Sperren das Konto im Team deaktivieren.

### Modellwahl pro Aufgabe
Automatisch wählt anhand des L.U.K.A.S.-Aufgabenprofils, der Agentenrolle und des bisherigen Auftrags zwischen GPT-6 Luna (kurze Routinefragen), GPT-6.1 Terra (Auswertung, Entwürfe) und GPT-6.2 Sol (komplexe Analyse, Code und Planung). Die Einteilung ist heuristisch. Die Auswahl im Einzelchat überschreibt die Automatik für diesen Agenten auch in Gruppen und Slack. Das tatsächliche Modell steht im Verlauf. Bei konfiguriertem Starttest werden fehlgeschlagene Modelle herausgefiltert. GPT-4.1 und mini entfallen bei erfolgreicher Aktivierung von Luna und Terra. Keine automatische Wiederholung einer fehlgeschlagenen Anfrage mit einem anderen Anbieter.

## Gmail und Drive im Plugin-Marktplatz

Jede Organisation nutzt eine eigene Standard-Installation mit eigener Datenbank, eigenem Schlüssel und eigener HTTPS-Adresse. Jedes Mitglied kann unter **Plugins → Meine Google-Konten** je ein Gmail- und ein Drive-Konto verbinden. Die Vorschau zeigt nach einem Klick maximal sechs Absender mit Betreff oder zwölf Dateinamen mit Änderungszeit an. Die Angaben gehen an den eigenen Browser. Der Ablauf ruft weder Agenten noch Modelle auf. Die öffentliche Demo bleibt gesperrt.

1. In der [Google Cloud Console](https://console.cloud.google.com/auth/clients) die Gmail API und Drive API aktivieren, Branding und Zielgruppe einrichten und für den Test die vorgesehenen Google-Konten als Testnutzer hinzufügen. Nur die benötigten Bereiche `https://www.googleapis.com/auth/gmail.metadata` und `https://www.googleapis.com/auth/drive.metadata.readonly` anfordern. Vor öffentlichem Betrieb die [Verifizierung und Sicherheitsprüfung](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) klären.
2. Einen Webanwendungs-Client anlegen. Für jede von Hareb Digital betriebene Installation die genaue Weiterleitungsadresse registrieren, zum Beispiel `https://team.example.org/api/plugins/google/callback`. Nur kontrollierte Domains verwenden. Für selbst verwaltete Installationen eigene Clients einrichten. Das zentrale Secret bleibt ausschließlich auf den eigenen Servern.
3. Serverseitig `ENTERPRISE_URL` auf den exakten HTTPS-Ursprung ohne abschließenden Schrägstrich setzen. `GOOGLE_CLIENT_ID` und `GOOGLE_CLIENT_SECRET` geschützt hinterlegen. Den bestehenden `ENTERPRISE_PLUGIN_KEY` beibehalten. In `ENTERPRISE_ENABLED_PLUGINS` die Einträge `gmail` und/oder `drive` ausdrücklich ergänzen. Bisherige Freigaben erhalten und `none` bei Aktivierung ersetzen. Gmail setzt das Nutzerrecht `mail`, Drive das Recht `knowledge` voraus. Bei einer Umstellung von einer nicht gesetzten Liste die gewünschten bisherigen Einträge explizit mit aufnehmen.
4. Cookies, Anmeldedaten, URL-Parameter der Rückleitung und Antworten aus Proxy- und Anwendungsprotokollen heraushalten. Die Google-Anmeldung im selben Browser innerhalb von zehn Minuten abschließen. Beim Anmelden per Schlüssel nach der Rückkehr denselben Schlüssel erneut eingeben. Mit Entra wird die bestehende Sitzung geprüft.
5. **Trennen** entfernt den verschlüsselten Zugang dieser Person lokal. Für den Widerruf bei Google zusätzlich die [Kontoverbindungen](https://myaccount.google.com/connections) prüfen. Vor einem Wechsel der öffentlichen Adresse, des OAuth-Clients oder der Anmeldeidentität die Verbindung trennen und danach neu einrichten.

Nach dem Enterprise-Build führt `node services/enterprise/google-market.test.mjs` die isolierten Tests mit simuliertem Google-Dienst aus. Für den anschließenden Live-Test zwei eigene Testnutzer mit unterscheidbaren, schon vorhandenen Metadaten verwenden. Jeweils separat anmelden, die eigene Vorschau laden und die Trennung kontrollieren. Externe Freigaben und Kontoveränderungen separat genehmigen lassen.
