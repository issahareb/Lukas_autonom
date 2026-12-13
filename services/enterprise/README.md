# L.U.K.A.S. Enterprise · Betrieb

[Systemwartung und Migration](WARTUNG.md) · [Betriebsleitfaden für die lokale Diagnose](RUNBOOK.md)

Entwicklungsstand mit lokaler Abnahme. Für den Kundenbetrieb fehlen die im [Prüfprotokoll](ABNAHME.md) ausgewiesenen Nachweise. [Bedienung und Rundgang](BEDIENUNG.md)

## Architektur und Vertrauensgrenze

Ein Deployment bedient genau eine Organisation. Jeder Stack braucht eigene PostgreSQL-Zugangsdaten, Modellendpunkte bzw. freigegebene Schlüssel, Browserdienst, Datenträger und Anwendungsschlüssel. Nie einen privaten API-Server, seine Datenbank oder seine Umgebungsdatei übernehmen. Der Worker läuft im Node-Prozess. PostgreSQL ist die persistente Warteschlange.

Der erste Start schreibt die unveränderliche Zuordnung von Datenbank, Organisation und Ablauf. Der Provisionierer verweigert bereits gefüllte Datenbanken ohne Zuordnung. Eine Vorschau aus PR 68 muss deshalb neu provisioniert werden. Nach Prüfung nur freigegebene Markdown-Dateien übertragen und Personen neu einladen. Keine alten Codes übernehmen. Die Isolation setzt auf getrennte Datenbanken. Innerhalb einer Datenbank gibt es keine zusätzliche Zeilensicherheit zwischen Organisationen. Für Laufzeitbetrieb einen auf diese Datenbank beschränkten Benutzer einsetzen. Der lokale Compose-Test verwendet den PostgreSQL-Initialbenutzer. Für Produktion Migrationen und DML-Rechte trennen.

Der Webserver authentifiziert Personen, beschränkt die Agentenauswahl und übergibt eine serverseitige Ausführungsumgebung an den originalen runLukasTurn. Tool-Batch, Arbeitsschleife, Kontextverdichtung, Router und Client stammen aus dem API-Server. Private Eingabeaufforderungen, globale Discovery, freie Shell, private Lernprozesse und nachgelagerte Sprachmodelle sind in diesem Pfad gesperrt. Die Unternehmensrollen verwenden einen eigenen eingeschränkten Dispatcher. Fünf Rollen übernehmen die Prompts aus SUBAGENTS. Die Queue ersetzt hier den privaten Hintergrundtimer. Das private Dashboard behält die Deployment-Konfiguration aus main.

## Erstinstallation im abgeschotteten Netz

1. Einen geprüften Commit auschecken. Node 22, npm 10+, PostgreSQL 16 und optional Docker Compose v2 mit BuildKit bereitstellen. Auf dem Mac FileVault, Netzteil, automatischen Wiederanlauf nach Stromausfall, Auto-Start des Containerdienstes und einen abgesicherten Fernzugang einrichten. Für den Mac mini liegen keine Hardwaremessungen vor.
2. Unter services/enterprise eine nur für den Betreiber lesbare .env anlegen. Werte im Secret-Manager erzeugen. Keine Ausgabe durch Debugging, Shell-Tracing oder Compose-Konfigurationsprotokolle. Variablen siehe unten.
3. Aus dem Verzeichnis services/enterprise starten. Vorher sicherstellen, dass der Compose-Projektname eindeutig ist. Beim ersten Start ist das DB-Volume leer.

```sh
docker compose -p lukas-staging up -d --build --wait
docker compose -p lukas-staging ps
curl -fsS http://127.0.0.1:3000/health
docker compose -p lukas-staging logs --tail 60 runtime
docker compose -p lukas-staging stop
docker compose -p lukas-staging start
```

Der Healthcheck prüft DB und Laufzeit des Workspace. Die Betriebsoberfläche nur über HTTPS freigeben. Reverse-Proxy mit TLS, begrenzten Requestgrößen, Login-Limits, genügend Zeit für Modellantworten und ohne Protokollierung von Query-Parametern, Body oder Cookies einsetzen. Private Dienste niemals über öffentliche Ports veröffentlichen.

Ohne Container alle Variablen in den Prozess laden, zusätzlich DATABASE_URL und ENTERPRISE_ISOLATED_DB=true setzen. Im Repository-Stamm ausführen.

```sh
npm ci --include=dev
node artifacts/api-server/build-enterprise.mjs
node services/enterprise/provision.mjs
NODE_ENV=production PORT=3000 ENTERPRISE_BIND_HOST=127.0.0.1 node services/enterprise/server.mjs
```

Bei Railway die Dockerfile-Einstellung direkt am neuen Dienst auf services/enterprise/Dockerfile setzen, Healthcheck /health auf dem konfigurierten PORT, Timeout 180 Sekunden. Den geprüften Commit fest zuordnen. Der bisherige Mechanismus zur Auswahl einer weiteren railway.json wird nicht mehr unterstützt. Der Root-Startpfad unterscheidet in scripts/railway-runtime.sh zwischen privater und Enterprise-Installation. Beide Enterprise-Variablen ENTERPRISE_TENANT und ENTERPRISE_ISOLATED_DB=true vor dem Verbinden der Quelle setzen. Keine produktiven Datenbanken an einen neuen Dienst binden. Die Dienste eines Railway-Environments teilen ein Netz. Eigene Datenbank und individuelle Passwörter ersetzen keine Firewall zwischen Projekten. Keine Deployments über den Vorschau-Branch. Ein Image bauen, per Digest festhalten und für weitere Workspaces unverändert verwenden. Neue Datenbank und neue Secret-Gruppe pro Workspace bereitstellen. Bei einer Evaluation keine produktiven Konten freischalten.

## Konfiguration

| Variable | Verwendung |
|---|---|
| ENTERPRISE_TENANT | Stabiler Slug aus kleinen ASCII-Buchstaben, Ziffern und Bindestrichen, beginnt mit Buchstabe |
| ENTERPRISE_RELEASE | Commit-SHA als Image-Tag und Kennung, auf Railway hat RAILWAY_GIT_COMMIT_SHA Vorrang |
| DB_PASSWORD, LOCAL_PORT | Compose benötigt ein frisches URL-sicheres Datenbankpasswort, zum Beispiel 32 kryptografisch zufällige Bytes in Hex. Port standardmäßig 3000 |
| ENTERPRISE_URL | Kanonischer HTTPS-Origin ohne abschließenden Schrägstrich |
| ENTERPRISE_EXPIRES_AT | Absoluter UTC-Zeitpunkt nur beim ersten Provisionieren. Fehlt der Wert, läuft der Workspace unbegrenzt |
| ENTERPRISE_ACCOUNTS, ENTERPRISE_USER_RUNS, ENTERPRISE_RUNS | Aktive Konten inklusive Owner, Tageslimit je Person, Tageslimit insgesamt. Standard 100, 100, 500 |
| ENTERPRISE_ROUNDS, ENTERPRISE_TOKENS | Standard 8 Modellrunden und 24000 gemessene Tokens je Auftrag einschließlich Delegation. Prüfung zwischen Aufrufen, keine harte Kostengarantie für den laufenden Aufruf |
| ENTERPRISE_PUBLIC_REFERENCES | true importiert zwei öffentliche Projektdokumente beim Start. Vor dauerhafter Löschung ausschalten |
| ENTERPRISE_ALLOWED_MODELS | Kommagetrennte Liste provider:modell, nur openai, anthropic, google oder local. Keine automatischen Ersatzanbieter bei Ausfall |
| LUKAS_LOCAL_BASE_URL, LUKAS_LOCAL_API_KEY | OpenAI-kompatibler lokaler Endpunkt einschließlich /v1 und optionaler Schlüssel. Für reine lokale Verarbeitung ausschließlich local-Modelle zulassen. Im Container bezeichnet localhost den Container |
| AI_INTEGRATIONS_OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY | Nur für ausdrücklich freigegebene Cloud-Modelle, getrennt vom privaten System |
| ENTERPRISE_BOOTSTRAP_TOKEN | Einmalwert für Erstaktivierung im Codemodus, mindestens 32 zufällige Bytes. Nur über einen gesicherten Kanal weitergeben |
| ENTERPRISE_BOOTSTRAP_SHA256 | Alternative zum Klartext beim Erststart. Ausschließlich den kleingeschriebenen SHA-256-Hexdigest eines hochentropischen Einmalcodes übergeben. Im Codemodus genau eine der beiden Bootstrap-Variablen setzen |
| ENTERPRISE_ENTRA_TENANT, ENTERPRISE_ENTRA_CLIENT, ENTERPRISE_ENTRA_SECRET, ENTERPRISE_ENTRA_OWNER | Einzelmandanten-App mit Callback /oidc/callback registrieren. Die letzte Variable ist die Objekt-ID des Owners. Alle vier zusammen setzen. MFA über Conditional Access erzwingen. In diesem Modus ist Code-Login deaktiviert |
| ENTERPRISE_RESEND_KEY, ENTERPRISE_FROM, ENTERPRISE_SUPPORT | Eingeschränkter Sendeschlüssel, verifizierter Absender, Supportkontakt. Vor Einsatz mit einer ausdrücklich autorisierten Adresse Annahme und Zustellung getrennt prüfen |
| SLACK_SIGNING_SECRET, SLACK_TEAM_ID, SLACK_APP_ID | Manifest hier anpassen und installieren. Slash-Command an /slack/commands senden. Mitglieds-ID im Team zuordnen |
| ENTERPRISE_QUEUE_KEY | 32 zufällige Bytes Base64 für verschlüsselte Slack- und Teams-Rückkanäle. Vor Rotation Queue abarbeiten. Keine alten Anfragen erneut senden |
| ENTERPRISE_BOT_CLIENT, ENTERPRISE_BOT_SECRET | Azure Bot mit Entra-Einzelmandant, HTTPS-Endpunkt /teams/messages und persönlichem Teams-Chat. Keine Gruppen oder Kanäle |
| ENTERPRISE_IMAP_HOST, ENTERPRISE_IMAP_USER, ENTERPRISE_IMAP_PASSWORD | Dediziertes Postfach nur für den Owner, TLS 993, INBOX lesend. Keine persönlichen Postfächer anderer Personen verbinden |
| ENTERPRISE_MAILBOXES | JSON-Objekt im Secret-Manager, Schlüssel ist die interne Personen-ID. Jeder Eintrag enthält host, user und password oder accessToken, optional port, starttls, watch und drafts. Vorgabe TLS 993, bei starttls=true verpflichtendes STARTTLS auf 143. Die Zuordnung ersetzt das Standardpostfach vollständig. Ohne Eintrag kein Zugriff. Kurze Token extern erneuern |
| ENTERPRISE_MAIL_WATCH_USER | Optional die interne ID genau einer berechtigten Person. Ab erstem UID-Stand alle zwei Minuten neue Nachrichten als Arbeitsauftrag einplanen. Bei UIDVALIDITY-Wechsel neue Basis setzen. Alle neuen Nachrichten können Modellkosten auslösen |
| ENTERPRISE_CLICKUP_TOKEN, ENTERPRISE_CLICKUP_LIST_IDS | Lesender Zugang, kommagetrennte Listen-IDs. Maximal fünf Listen und zehn Seiten je Liste |
| ENTERPRISE_FATHOM_KEY, ENTERPRISE_FATHOM_MEETING_IDS | Nur freigegebene Recording-IDs. Bis zu zehn Seiten, gekürzte Zusammenfassungen und Transkripte |
| ENTERPRISE_BROWSER_URL, ENTERPRISE_BROWSER_TOKEN, ENTERPRISE_BROWSER_HOSTS | Separater privater Browserdienst aus services/browser, gemeinsames RPC-Geheimnis mit LUKAS_BROWSER_TOKEN, kommagetrennte erlaubte Start-Hosts. Persistentes BROWSER_DATA_DIR. Keine Anmeldedaten oder vertraulichen URLs verwenden. Neues RPC /restricted erforderlich, ohne Seiten-JavaScript, externe Ressourcen und Redirects. Dedizierte private Instanz verwenden |
| ENTERPRISE_FORM_GRANTS | Optionales JSON-Array mit einmaligen Freigaben nur für selbst kontrollierte, risikoarme Formulare. Ohne Eintrag keine Übertragung |

## Obsidian-Import

Einmalig vom Repository-Stamm mit einer gültigen persönlichen Owner-Sitzung im geschützten Prozess-Environment ausführen. ENTERPRISE_OWNER_TOKEN ist das temporäre Sitzungstoken, kein Aktivierungscode. ENTERPRISE_URL auf den freigegebenen HTTPS-Origin setzen. Pfad und Inhalt der zu importierenden Dateien vorab prüfen.

```sh
node services/enterprise/import-vault.mjs "$VAULT_PATH"
```

Der Import überspringt versteckte Ordner, Symlinks und Markdown-Dateien über 100000 Bytes. Die Quelle ist der relative Pfad ab dem gewählten Verzeichnis. Ein gleicher Pfad aktualisiert denselben Eintrag und setzt die Personenrechte auf den Owner zurück. Freigaben vorab dokumentieren und nach dem Import erneut setzen. Löschungen im Vault werden nicht automatisch übertragen. Das Skript erst nach Prüfung gegen einen eigenen Testbestand auf einen weiteren Bestand anwenden.

## Aktionsfreigaben und Datenhaltung

Freigaben sind Betreiberkonfiguration. Ein Formular benötigt eine einmalige id aus Kleinbuchstaben, Ziffern und Bindestrichen, interne Personen-ID user, Zweck purpose, vollständige HTTPS-Adresse url, Ziel endpoint derselben Origin, erlaubte Feldnamen fields, exakten Bestätigungstext success und absoluten Ablauf expires mit Zeitzone. Nur ein Formular mit POST und URL-kodierten Text-, Such- oder E-Mail-Feldern und einem namenlosen Submit-Button. Kein Zugang zu Passwörtern, rechtlichen Erklärungen, Kontoregistrierungen, Zahlungen oder beliebigen Websites. Die IT muss diese Bedingungen vor der Freigabe am konkreten Ziel überprüfen. Eingaben werden nur bei persönlicher Bestätigung übermittelt. Ein verbrauchter Grant darf nicht umgewidmet werden. Im Zweifel liegt der Ausgang im Zielsystem. Keine automatische Wiederholung. Der Screenshot kann personenbezogene Daten enthalten.

Für IMAP aktiviert watch=true den Eingangswächter für genau diese Personen-ID. drafts bezeichnet einen existierenden Entwurfsordner. Zum Schreiben muss die Person den Text im Web bestätigen. Eintrag und Übertragung sind getrennt. Bei unklarer Serverantwort verbleibt ein Prüfvermerk. Es gibt keinen SMTP-Versandpfad. Bei Änderung der Zuordnung vorab das Mailrecht entziehen, den Postfachwechsel prüfen und die Person erneut berechtigen. Damit werden laufende Aufträge beendet und alte Kontexte verworfen. Die Ablage im Postfach unterliegt dessen Löschrichtlinie.

Die Migration 004 führt personenbezogene Versionsnummern ein und übernimmt die bisherige Versionsnummer. Ein Entzug löscht die Ergebnisse und den Kontext der betroffenen Personen. Metadaten, Auftragstexte, persönliche Dateien, Aktionsbelege und externe Postfächer haben einen eigenen Lebenszyklus. Das Deaktivieren eines Kontos ist keine vollständige Löschung. Die privaten Dateien liegen in PostgreSQL, ohne zusätzliche anwendungsseitige Verschlüsselung. Datenbank, Browser-Datenträger und Sicherungen geschützt und verschlüsselt betreiben.

## Evaluation aus demselben Image

Nach Abnahme das vorhandene Image per unveränderlichem Digest in EVAL_IMAGE referenzieren und vorab auf den Rechner laden. Ein neues Compose-Projekt verwenden. Vom Repository-Stamm mit getrenntem Secret-Manager starten. EVAL_DB_PASSWORD, EVAL_TENANT, EVAL_BOOTSTRAP_SHA256, EVAL_EXPIRES_AT und EVAL_MODELS sind Pflicht. EVAL_LOCAL_URL samt optionalem EVAL_LOCAL_KEY oder EVAL_OPENAI_KEY ausschließlich für die Evaluation konfigurieren. Die Frist durch ein absolutes UTC-Datum setzen. Der erste Start bindet sie an die Datenbank. Die Vorlage beschränkt den Zugang auf elf Konten, zehn Aufträge je Person und 40 pro Tag, sechs Modellrunden und 12000 Tokens je Lauf. Die Provider-Obergrenze separat setzen. Einladungsversand benötigt EVAL_RESEND_KEY, EVAL_FROM, EVAL_PUBLIC_URL und EVAL_SUPPORT. Das lokale Portmapping EVAL_PORT ist auf Loopback beschränkt. Keine produktiven Secrets aus der normalen Installation übernehmen.

```sh
docker compose -f services/enterprise/compose.evaluation.yaml -p lukas-evaluation up -d --no-build --wait
docker compose -f services/enterprise/compose.evaluation.yaml -p lukas-evaluation ps
```

## Wartung und Wiederanlauf

- Codezugänge laufen nach 24 Stunden ab, Sitzungen nach zwölf Stunden. Bei ausgesperrtem Owner im Codemodus einen neuen ENTERPRISE_BOOTSTRAP_TOKEN im Secret-Manager setzen. Mit korrekter Datenbank und Tenant-ID einmal `node services/enterprise/rotate.mjs` im aktualisierten Environment ausführen. Die alten Owner-Sitzungen werden ungültig. Eine Änderung der Umgebung allein erneuert den Code nicht. Der alte Dienst aus PR 68 hat einen anderen Mechanismus und muss vor einer Freigabe gesondert rotiert oder abgeschaltet werden.
- Bei Fehlern zuerst /health, freien Speicher, PostgreSQL, Systemzeit, Workspace-Ablauf, Modellfreigabe und Providerzugang prüfen. Fehlender Verbrauch blockiert weitere Runden. Unterbrochene externe Aktionen im Zustand uncertain beim Anbieter abgleichen. Nur nach belegtem Ausbleiben erneut beauftragen.
- Vor Updates Worker anhalten, vollständiges Backup einschließlich Browser-Volume und getrennt gesicherter Schlüssel anlegen. Aus services/enterprise mit restriktiver Dateimaske und verschlüsseltem Ziel arbeiten.

```sh
umask 077
docker compose -p lukas-staging stop runtime
docker compose -p lukas-staging exec -T db pg_dump -U postgres -Fc lukas > "$BACKUP_FILE"
docker compose -p lukas-staging exec -T db createdb -U postgres restore_check
docker compose -p lukas-staging exec -T db pg_restore -U postgres --exit-on-error -d restore_check < "$BACKUP_FILE"
docker compose -p lukas-staging exec -T db psql -U postgres restore_check -c 'select tenant,revision,expires from enterprise_workspace'
docker compose -p lukas-staging start runtime
```

- Wiederherstellung in neuer isolierter Umgebung prüfen. Vor Wiederaufnahme aus Backups alte Sessions sperren, Codes rotieren und gespeicherte Queue-Zustände abgleichen. Für Rollback alten Image-Digest und dazugehörige geprüfte Sicherung verwenden. Keine Abwärtsmigration auf einer laufenden Datenbank.
- Bei Verdacht auf Datenabfluss Zugriff sperren, Jobs anhalten, Provider- und Sitzungsschlüssel widerrufen, Audit sichern, betroffene Personen und Zeitraum bestimmen und Datenschutzverantwortliche einbeziehen. Vor Produktionsstart Löschfristen, Auftragsverarbeitung, Empfängerländer und Auskunftsverfahren vereinbaren.
- Ablauf sperrt Zugriffe. Nach vereinbarter Exportfrist den gesamten Workspace inklusive Datenbank, Browser-Volume, externer Tokens, Browser-Backups und Providerprotokolle gemäß Aufbewahrungsplan entfernen. Dies ist ein Betreiberprozess. Der Ablauf löscht keine Datenträger automatisch.
