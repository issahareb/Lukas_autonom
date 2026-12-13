# System und Wartung · Revision 5

## Installationsgrenze

Dieser Zweig führt Funktionen der Vorschau in die eigenständige Enterprise-Runtime über. Die bestehende Demo unter services/enterprise-demo bleibt separat. Keine Demo-Datenbank, Chats oder Schlüssel übernehmen. Nur freigegebene Markdown-Dateien in einen frisch provisionierten Kundenbereich importieren. Personen und Dienste neu zuordnen. Gültige bestehende Runtime-Installationen bis Revision 4 über provision.mjs nach geprüftem Backup aktualisieren. Vorher alte Worker anhalten. Die alte Runtime akzeptiert die neue Revision nicht. Für die Rückkehr werden das alte Image und eine dazu passende Datenbanksicherung benötigt.

## Betrieb

- Zugriff auf Systemfunktionen hat ausschließlich die Geschäftsführung. Änderungen sind an die aktuelle Sitzung, den gespeicherten Inhalt und eine Konfigurationsversion gebunden. Die Vorschau verfällt nach fünf Minuten. Bestätigung ist einmalig. Die letzten Freigaben stehen im Cockpit. Keine generische Befehlsausführung, keine Dienstneustarts, keine automatische Installation von Updates.
- Laufzeit und PostgreSQL werden tatsächlich abgefragt. Für Teams und Slack zeigt die Oberfläche die Konfiguration an. Der Assistent nennt gegebenenfalls den letzten erfolgreichen Agentenlauf. Das ist kein Zustellbeleg. Der IMAP-Test liest nur den Status des persönlichen Posteingangs. Die MCP-Prüfung prüft die Werkzeugliste. /health muss für Ausfälle des gesamten Hosts von einem zweiten System überwacht werden.
- Die lokale KI-Erklärung nutzt ausschließlich das erste freigegebene local-Modell. Nur einen selbst kontrollierten lokalen Modellserver konfigurieren. Die Modellanfrage enthält die Frage, RUNBOOK.md und ausgewählte Systemdaten ohne Nachrichten, Chatverläufe, Dokumentinhalte oder Konfigurationsschlüssel. Der einzige Zugriff des Assistenten ist read_status. Die Schnellprüfung bleibt ohne Modell verfügbar.
- Standard-IMAP-Zugangsdaten gelten nur für owner. Andere Konten explizit über ENTERPRISE_MAILBOXES zuordnen. Für interne MCP-Suche sind mcp und knowledge erforderlich. Extern sind ENTERPRISE_MCP_SERVERS als JSON-Liste mit name, url, tool und argument sowie ENTERPRISE_MCP_ASSIGNMENTS als JSON-Objekt mit Benutzer-ID auf name und key erforderlich. Nur geprüfte HTTPS-Suchwerkzeuge mit einem Textparameter zulassen. Der Betreiber prüft die tatsächliche Lesefunktion und verwaltet Zugangsdaten außerhalb der Oberfläche. Modelle erhalten keine Schlüssel.
- Das Modellprofil wird pro ausführender Rolle aus der Schnittmenge erlaubter Modelle gewählt. Bei lokaler Erstwahl bleibt die Automatik lokal. Manuelle Auswahl gilt für den gesamten Auftrag. Tokenlimits zählen gemessene Eingabe und Ausgabe einschließlich fehlgeschlagener Läufe mit Beleg. Parallel laufende Aufrufe können überschreiten. Bei fehlendem Beleg sperrt ein eingerichtetes Monatslimit weitere Aufrufe für die Rolle bis zur Klärung. Kein garantierter Geldbetrag.
- Aktuelle und historische Agentenprofile enthalten Anweisungen und Text-Skills. Keine Geheimnisse eintragen. Das Wiederherstellen eines Profils führt dieselbe Rechteprüfung und Kontextbereinigung wie Speichern aus. Es stellt keine gelöschten Kontexte wieder her.

## Datenbanksicherungen auf dem lokalen Datenbankhost

Ein separater Betreiberprozess benötigt Node.js, die installierten Repository-Abhängigkeiten, pg_dump und pg_restore in derselben Hauptversion wie der Server. Er benötigt eine lokale PostgreSQL-Verbindung über localhost oder 127.0.0.1 ohne URL-Optionen. Die zugehörige PostgreSQL-Rolle braucht Leserechte für die Sicherung, Zugriff auf das Auftrags- und Sicherungsprotokoll sowie für die Probe das Recht zum Anlegen einer eigenen Prüfdatenbank. Diese zusätzlichen Rechte nicht dem Webprozess geben.

Nur dem Betreiberprozess DATABASE_URL, ENTERPRISE_ISOLATED_DB=true, ENTERPRISE_TENANT, ENTERPRISE_BACKUP_DIR (absolut, privat mit 0700, außerhalb des Repositorys) und ENTERPRISE_BACKUP_KEY (eigene zufällige 32 Bytes als 64 Hexzeichen) bereitstellen. Schlüssel getrennt sichern. Ein verlorener Schlüssel macht die Archive unlesbar. Die Sicherung ist für kleine Datenbanken bis 256 MiB komprimiert ausgelegt. Bei größeren Installationen einen separaten Betrieb für Datenbanksicherung vorsehen.

Den folgenden Aufruf beispielsweise einmal pro Minute als eigenen launchd-Job außerhalb des Webdiensts starten. Er verarbeitet maximal einen freigegebenen Auftrag, prüft die Sitzung erneut und beendet sich. Nach drei Minuten ohne Signal sperrt die Oberfläche neue Sicherungsaufträge. Die Betreiberumgebung muss ein vollständiges PATH für die PostgreSQL-Werkzeuge besitzen.

```sh
node services/enterprise/backup-worker.mjs
```

Unter **Datenbanksicherungen** eine Kopie vorbereiten und bestätigen. Angemeldet bleiben und den Status aktualisieren. Eine noch wartende Anforderung verfällt nach zehn Minuten. „Gestartet, Ergebnis offen“ nach einer Unterbrechung manuell prüfen. Kein automatischer Neuversuch. Für die Wiederherstellungsprobe den konkreten Eintrag auswählen und separat bestätigen.

Alternativ lokal unter dem Betreiberkonto aus dem Projektstamm ausführen.

```sh
id=$(node services/enterprise/backup.mjs create) &&
node services/enterprise/backup.mjs verify "$id" &&
node services/enterprise/backup.mjs drill "$id"
```

AES-256-GCM bindet jede Datei an Organisation und ID. Die Probe prüft Dateihash, Authentizität und Archivverzeichnis, stellt die Daten in einer zufällig benannten neuen Prüfdatenbank wieder her und prüft Mandant, Revision und Lesbarkeit zentraler Tabellen. Anschließend wird nur diese Prüfdatenbank entfernt. Eine vollständige produktive Wiederherstellung, Browserdaten, Aufbewahrung, externe Kopien und Schlüsselverwaltung bleiben gesonderte Betreiberaufgaben. Alte Sitzungen und Auftragszustände vor einem produktiven Wiederanlauf prüfen.

## Reproduzieren

Nur auf einem lokalen, entbehrlichen Testcluster mit ADMIN_DATABASE_URL, Chromium und den passenden PostgreSQL-Werkzeugen ausführen. Für System-Chromium BROWSER_EXECUTABLE_PATH setzen.

```sh
node artifacts/api-server/build-enterprise.mjs
ENTERPRISE_TEST_BACKUP=1 node services/enterprise/integration.mjs
```

Der Standardlauf nutzt für die neue Gruppen- und Diagnoseprüfung einen lokalen Modell-Doppelgänger. Er prüft Schnittstelle, Kontext und Berechtigungen. Die Antwortqualität eines echten Modells, Teams, Slack und die Mac-Hardware benötigen separate Abnahmen. ENTERPRISE_TEST_MODEL=1 ist für die bereits dokumentierte lokale Qwen-Prüfung vorgesehen.

## Mac mini mit Docker Compose aktualisieren

Der Betreiber führt den Wechsel außerhalb der Webanwendung aus. Vorab die aktuelle und die freigegebene Zielversion lokal als lukas-enterprise mit vollständiger Commit-ID als Tag bereitstellen. Herkunft und Digest der Images separat prüfen. Die Versionsmarkierung im Image dient nur zur Zuordnung. Beide Images benötigen die in dieser Version verwendeten Datenbanktabellen. Node ab 22, Docker Compose, ein eindeutiges Projekt und eine private .env mit Dateimodus 600 sind erforderlich. Die aktuelle Version muss in ENTERPRISE_RELEASE stehen. Keine abweichenden Compose-Variablen im Terminal setzen.

Vor jeder Wartung eine verschlüsselte Sicherung mit Wiederherstellungsprobe erstellen. Den externen Zugriff am Proxy sperren, die Warteschlange im Cockpit pausieren, laufende Aufträge abschließen und weitere Datenbankclients trennen. Platz für eine vollständige Kopie der Datenbank einplanen.

Aus services/enterprise nach der Freigabe ausführen.

```sh
node release.mjs "$PROJEKT" "$FREIGEGEBENER_COMMIT"
```

Der Ablauf prüft die Images und den Zustand der Warteschlange. Er stoppt die Runtime, kopiert die Datenbank im PostgreSQL-Cluster und startet die Zielversion auf der Kopie. Nur bei erfolgreicher Prüfung von Version, Datenbank und Modellkonfiguration erfolgt die dauerhafte Umschaltung. Bei Fehlern versucht er die vorherige Kombination wieder zu starten. Bei Abbruch oder Stromausfall zuerst den Zustand von .env, Runtime und Datenbank abgleichen. Eine zurückgebliebene .release-lock erst nach dieser Prüfung entfernen.

Für die reine Rückkehr zum vorherigen Code den ersten Befehl mit der alten Commit-ID ausführen. Für die Rückkehr zum vorherigen Datenstand ist eine separate ausdrückliche Freigabe erforderlich. Alle seither erstellten Daten fehlen danach im aktiven System. Beide ursprünglichen Datenbanken bleiben erhalten.

```sh
node release.mjs "$PROJEKT" "$VORHERIGER_COMMIT" --restore-previous-data
```

Bei abweichenden Berechtigungen, Aufträgen oder Sitzungen bricht die Wiederherstellung ab. In diesem Fall ist ein manueller Abgleich erforderlich. Externe Aktionen wie bereits gesendete Nachrichten bleiben bestehen. Nach jedem Wechsel Anmeldungen, Verbindungen und Modellantworten prüfen, dann erst die Warteschlange und den Proxy freigeben. Die Datenbankkopien im selben Volume sind kein Schutz vor Hardwareverlust. Die separate Sicherung und der Schutz der Schlüssel bleiben erforderlich.

## Unabhängige Prüfung und Wiederaufnahme von Hintergrundaufträgen

ENTERPRISE_SUPERVISION=true aktiviert die Ergebnisprüfung nach einem Neustart. ENTERPRISE_REVIEW_MODELS enthält die freigegebenen Prüfmodelle mit Anbieterpräfix und Kommatrennung. Alle Modelle müssen auch in ENTERPRISE_ALLOWED_MODELS und dem jeweiligen Agentenprofil erlaubt sein. Die unabhängige Prüfung benötigt eine freie Modellrunde, Tokenbudget und eine andere Modellkennung als alle am Entwurf beteiligten Autoren. Bei lokaler Ausführung bleibt die Prüfung lokal. Die Modellkonfiguration muss verschiedene Aliasnamen desselben tatsächlichen Modells ausschließen. Der Prüfagent hat keine Werkzeuge und keine automatische Ausweichroute.

Die Prüfung gilt für Warteschlangenaufträge mit Belegpflicht, hoher Priorität ab 2, Orchestrierung oder komplexen Aufgaben wie Analysen, Vergleichen und Berechnungen. Der Prüfer sieht die Aufgabe, den Entwurf und bis zu 20 Quellenkennungen mit Versionsangabe. Für die inhaltliche Kontrolle eines vollständigen Originaldokuments bleibt eine gesonderte Prüfung erforderlich. Die technische Kontrolle auf geforderte Quellen oder Screenshots erfolgt auch ohne KI-Prüfung. Bei fehlenden Nachweisen oder Ablehnung erhält der Auftrag den Zustand blocked. Unklare Ausgänge erscheinen als uncertain. Beide Zustände verhindern die automatische Zustellung. Die Geschäftsführung sieht im Systembereich Anzahl und Tokenverbrauch abgeschlossener Prüfungen sowie die Zahl ungeklärter Aufträge.

Der Dienst speichert Zwischenergebnisse im selben PostgreSQL-Workspace wie den Auftrag. Eine neue Berechtigungsversion sperrt alte Ergebnisse und trennt die gelernten Abläufe. Entwürfe aus abgeschlossenen Aufträgen werden bei der nächsten Bereinigung entfernt. Die Datenbankbenachrichtigung weckt weitere Instanzen nach einem Commit. Die reguläre Abfrage im Zehnsekundentakt bleibt für Zeitaufträge erhalten. Ein Neustart zwischen Speicherung und Prüfung oder nach der Freigabe kann ab dem letzten eindeutigen Stand fortsetzen. Bei unklarem Modellaufruf oder Versand wird kein zweiter Versuch gestartet. Bei manueller Nachbearbeitung zunächst den externen Verlauf abgleichen.

Übereinstimmende Prüfschritte werden pro Person, Berechtigungsversion, Agent und Aufgabentyp nach drei positiven Bewertungen als Anleitung wiederverwendet. Eine negative Bewertung derselben Folge sperrt sie im betrachteten Fenster von 20 Entscheidungen und 30 Tagen. Es werden ausschließlich vordefinierte Arbeitsschritte übernommen. Modelle werden nach fünf Messungen je freigegebener Option anhand der durchschnittlichen Tokenzahl ausgewählt. Die automatische Auswahl ist auf Prüfer beschränkt. Es handelt sich um eine Tokenmetrik, keine Rechnung in Euro.

Die Integrationssuite prüft die Übergänge mit einem lokalen Modelltestserver, PostgreSQL und Chromium. Vor dem produktiven Einsatz tatsächliche Modellantworten und die Zustellung in den freigegebenen Kanälen separat abnehmen.
