# L.U.K.A.S. Enterprise · Betrieb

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

Für Railway als Konfigurationsdatei services/enterprise/railway.json wählen. Der Repository-Root enthält den privaten Deploy-Pfad. Keine Deployments über den Vorschau-Branch. Ein Image bauen, per Digest festhalten und für weitere Workspaces unverändert verwenden. Neue Datenbank und neue Secret-Gruppe pro Workspace bereitstellen. Bei einer Evaluation keine produktiven Konten freischalten.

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
| ENTERPRISE_ENTRA_TENANT, ENTERPRISE_ENTRA_CLIENT, ENTERPRISE_ENTRA_SECRET, ENTERPRISE_ENTRA_OWNER | Einzelmandanten-App mit Callback /oidc/callback registrieren. Die letzte Variable ist die Objekt-ID des Owners. Alle vier zusammen setzen. MFA über Conditional Access erzwingen. In diesem Modus ist Code-Login deaktiviert |
| ENTERPRISE_RESEND_KEY, ENTERPRISE_FROM, ENTERPRISE_SUPPORT | Eingeschränkter Sendeschlüssel, verifizierter Absender, Supportkontakt. Vor Einsatz mit einer ausdrücklich autorisierten Adresse Annahme und Zustellung getrennt prüfen |
| SLACK_SIGNING_SECRET, SLACK_TEAM_ID, SLACK_APP_ID | Manifest hier anpassen und installieren. Slash-Command an /slack/commands senden. Mitglieds-ID im Team zuordnen |
| ENTERPRISE_QUEUE_KEY | 32 zufällige Bytes Base64 für verschlüsselte Slack- und Teams-Rückkanäle. Vor Rotation Queue abarbeiten. Keine alten Anfragen erneut senden |
| ENTERPRISE_BOT_CLIENT, ENTERPRISE_BOT_SECRET | Azure Bot mit Entra-Einzelmandant, HTTPS-Endpunkt /teams/messages und persönlichem Teams-Chat. Keine Gruppen oder Kanäle |
| ENTERPRISE_IMAP_HOST, ENTERPRISE_IMAP_USER, ENTERPRISE_IMAP_PASSWORD | Dediziertes, allen Mail-Agent-Nutzern explizit delegiertes Postfach, TLS 993, INBOX lesend. Keine persönlichen Postfächer anderer Personen verbinden |
| ENTERPRISE_MAIL_WATCH_USER | Optional die interne ID genau einer berechtigten Person. Ab erstem UID-Stand alle zwei Minuten neue Nachrichten als Arbeitsauftrag einplanen. Bei UIDVALIDITY-Wechsel neue Basis setzen. Alle neuen Nachrichten können Modellkosten auslösen |
| ENTERPRISE_CLICKUP_TOKEN, ENTERPRISE_CLICKUP_LIST_IDS | Lesender Zugang, kommagetrennte Listen-IDs. Maximal fünf Listen und zehn Seiten je Liste |
| ENTERPRISE_FATHOM_KEY, ENTERPRISE_FATHOM_MEETING_IDS | Nur freigegebene Recording-IDs. Bis zu zehn Seiten, gekürzte Zusammenfassungen und Transkripte |
| ENTERPRISE_BROWSER_URL, ENTERPRISE_BROWSER_TOKEN, ENTERPRISE_BROWSER_HOSTS | Separater privater Browserdienst aus services/browser, gemeinsames RPC-Geheimnis mit LUKAS_BROWSER_TOKEN, kommagetrennte erlaubte Start-Hosts. Persistentes BROWSER_DATA_DIR. Keine Anmeldedaten oder vertraulichen URLs verwenden. Weiterleitungen zusätzlich per Netzwerkregel beschränken |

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
