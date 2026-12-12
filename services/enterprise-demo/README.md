# L.U.K.A.S. Enterprise — reale Evaluation

Diese isolierte Instanz verwendet den vorhandenen L.U.K.A.S.-Modellclient, das Modellrouting, die Provider-Auswahl und die Verbrauchsmessung. Sie verwendet **keine private Owner-Memory, keine produktiven Tools und keine fiktiven Antworten**. Alle externen Integrationen sind lesend. Der Branch ist eine separate Deployment-Variante und darf nicht unverändert nach main gemergt werden.

## Inbetriebnahme
Node 22+, eigene leere PostgreSQL-Datenbank. Niemals die produktive L.U.K.A.S.-Datenbank verwenden. Konfiguration ausschließlich über Umgebungsvariablen:
- `DATABASE_URL` (dedizierte Datenbank), `ENTERPRISE_ISOLATED_DB=true`
- `ENTERPRISE_BOOTSTRAP_TOKEN`: zufälliger Zugangsschlüssel mit mindestens 32 Zeichen, nur privat übermitteln.
- `ENTERPRISE_ALLOWED_MODELS=openai:gpt-4.1-mini` (Beispiel; nur wirklich verfügbare Modell-IDs eintragen); Provider-Variablen gemäß bestehendem Modellclient.
- `ENTERPRISE_PUBLIC_REFERENCES=true`: optionale echte, öffentliche Hareb-Digital-Benchmark-Dokumente; ausdrücklich keine Kundendaten.
- `SLACK_SIGNING_SECRET`, `SLACK_TEAM_ID`, optional `SLACK_APP_ID`; Slack-App aus Manifest installieren und Mitglieds-IDs im Team-Dashboard zuordnen.
- IMAP: `ENTERPRISE_IMAP_HOST`, `ENTERPRISE_IMAP_USER`, `ENTERPRISE_IMAP_PASSWORD`. Ausschließlich ein dediziertes Testpostfach freigeben.
- ClickUp: `ENTERPRISE_CLICKUP_TOKEN`, `ENTERPRISE_CLICKUP_LIST_IDS` (Komma-getrennt).
- Fathom: `ENTERPRISE_FATHOM_KEY`, `ENTERPRISE_FATHOM_MEETING_IDS` (Komma-getrennt, nur explizit freigegebene Aufzeichnungen).

Start: `npm ci --include=dev`, `node artifacts/api-server/build-enterprise.mjs`, `npm run db:deploy`, `node services/enterprise-demo/server.mjs`. Railway verwendet den separaten Dockerfile. Mac mini: dieselben Befehle mit eigenem PostgreSQL, optional lokalem OpenAI-kompatiblen Modellserver und `launchd` für den Prozess. TLS über Reverse-Proxy bzw. privaten VPN-Zugang, Backups, Firewall und Neustarttests gehören zur Übergabe. On-prem-Modellpfade müssen explizit in die Allowlist; kein stiller Provider-Fallback.

## Testablauf
Owner anmelden; persönliche Mitarbeiterkonten anlegen; Wissensrechte und Agentenrechte vergeben; echte Markdown-Datei importieren; Modellaufträge ausführen; Verbrauch und Audit einsehen. Mitarbeiter mit unterschiedlichen Rechten anmelden und Zugriffsverweigerung überprüfen. Slack `/lukas help`, dann `/lukas knowledge <Frage>`; Antworten sind nur für den ausführenden Nutzer sichtbar. Quellenstatus zeigt Konfiguration, nicht verifizierte Erreichbarkeit. Ohne externe Zugangsdaten bleiben Anschlüsse inaktiv.

Obsidian: manuell im Web importieren oder `ENTERPRISE_URL=... ENTERPRISE_OWNER_TOKEN=... node services/enterprise-demo/import-vault.mjs /pfad/zum/vault`. Importiert echte Markdown-Dateien als getrennte Quellen, standardmäßig nur für Owner. Kein automatischer Löschabgleich.

## Grenzen
Evaluation, kein produktionsreifes IAM: persönliche zufällige Schlüssel statt SSO, 14 Tage Laufzeit, höchstens 11 aktive Konten, eine Organisation, eine explizit freigegebene Mailbox, keine Schreibaktionen, begrenzte Quellenabfragen und Modellrunden. Skill-Markdown kann als Wissen importiert werden, wird nicht als beliebiger Code ausgeführt. API-Zugänge und Slack-Installation sind notwendige Voraussetzungen für echte externe Integrationstests. Mac-Dauerbetrieb muss auf der Zielhardware getestet werden. Kein Zugriff auf produktive Konten oder private Erinnerungen. Der Gesamtverbrauch pro Aufgabe wird anhand der Provider-Nutzung erfasst, unbekannte Usage bleibt null. Historie wird bei Rechte-/Dokumentänderungen gelöscht.
