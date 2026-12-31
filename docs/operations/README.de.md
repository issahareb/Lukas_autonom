# L.U.K.A.S. betreiben

[English](README.md) · Deutsch · [Projektstart](../../README.de.md) · [Dokumentation](../README.md)

[Installation](#installation) · [Anbietereinstellungen](#vor-der-anbieterwahl) · [Funktionen](#funktionen) · [Updates](#updates-und-wiederherstellung) · [Quellcode](#entwicklung)

## Installation

- **Windows** · Führe `wsl --install` bei Bedarf in PowerShell mit Administratorrechten aus. Starte den Rechner neu, wenn Windows dazu auffordert. Aktiviere in Docker Desktop unter *Settings → Resources → WSL Integration* deine Linux-Distribution. Führe die weiteren Befehle in Ubuntu in deinem Linux-Heimverzeichnis aus. [Anleitung für WSL 2](https://docs.docker.com/desktop/features/wsl/)
- **macOS** · Wähle [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/) passend zu Apple Silicon oder Intel. Warte, bis Docker läuft. Verwende im Terminal für das Skript ausdrücklich `bash install.sh`, auch bei Zsh als Standardshell.
- **Linux** · Verwende Bash mit `curl` und [Docker Engine](https://docs.docker.com/engine/install/) mit Compose. Falls Docker fehlt, kann der Installer das Installationsskript von Docker ausführen.

Prüfe in der gewählten Shell `docker info` und `docker compose version`.
Öffne nach dem Start auf demselben Rechner `http://127.0.0.1:8080` im Browser.
Für den dauerhaften Betrieb müssen Rechner und Docker aktiv bleiben.

Der [Schnellstart](../../README.de.md#betrieb) verwendet das [Installationsskript](../../install.sh).
Es benötigt Docker Compose ab Version 2.24. Das Installationsverzeichnis ist standardmäßig
`$HOME/lukas` oder für root `/opt/lukas`. Die Sprache folgt deinem System.
Mit `LUKAS_INSTALL_LANG=en` oder `LUKAS_INSTALL_LANG=de` legst du sie beim Start fest.

Die Standardadresse `127.0.0.1:8080` gilt auf dem Rechner, auf dem L.U.K.A.S.
läuft. Verwende für den Fernzugriff einen SSH-Tunnel oder HTTPS. Für automatisches
TLS richte die Domain auf den Server, öffne die Ports 80 und 443, ersetze den
Beispielnamen und starte das geprüfte Skript mit der Domain-Option.

```bash
LUKAS_DOMAIN=app.example.org \
  bash install.sh
```

**Download im Terminal** · In einem leeren Verzeichnis kannst du das
Skript auch so speichern. Prüfe es vor dem Start mit `bash install.sh`.

```bash
host=raw.githubusercontent.com
repo=issahareb/Lukas_autonom
base=https://$host/$repo/main
curl -fsSLo install.sh \
  "$base/install.sh"
```

### Docker Compose

Prüfe für die manuelle Installation die [Compose-Datei](../../docker-compose.yml),
setze ein eigenes `POSTGRES_PASSWORD` und starte im Projektordner mit `docker compose up -d`.
Lass den Port auf der Loopback-Adresse. Compose stellt `DATABASE_URL` bereit und bindet
das Volume `lukas-daten` unter `/daten` ein. Bei `docker run` brauchst du dieselbe
dauerhafte Einbindung, etwa `-v lukas-daten:/daten` mit dem tatsächlichen Volume-Namen.

Fehlen `LUKAS_API_TOKEN` und `LUKAS_TRESOR_SCHLUESSEL`, kann das Image sie erzeugen,
wenn `LUKAS_DATEN_DIR` auf dauerhaften Speicher zeigt. Lies den Anmeldetoken
vertraulich aus `/daten/geheimnisse.json`. Die Datei enthält auch den Tresorschlüssel.
Sie gehört weder in Logs noch in Chats oder geteilte Terminals. Bei flüchtigem
Speicher musst du beide Geheimnisse über die Plattform setzen. Ohne Tresorschlüssel
können gespeicherte Anbieterzugänge unbrauchbar werden.

## Vor der Anbieterwahl

Nutze für den ersten Test Beispieldaten und ein eingeschränktes Anbieterkonto.
Lies das [Konfigurationsbeispiel](../../.env.example) zu den folgenden Einstellungen.
Bei Installation über das Skript gehören eigene Einstellungen in `lukas.env`.
Explizite Umgebungsvariablen in Compose haben Vorrang. Prüfe die wirksamen
Einstellungen, ohne geheime Werte auszugeben.

**Datenfluss.** Angebundene Anbieter können Gesprächstexte, abgerufene Dokumente,
Werkzeugausgaben und Bildschirmfotos verarbeiten. Prüfe Zieladresse, zulässige
Datenklassen, Speicherfristen und nötige Verträge. `LUKAS_ROUTE_POLICY` kann
Modellwege im [gemeinsamen Client](../../lib/lukas-core/src/model/route-policy.ts)
einschränken. Ohne diese Regel greift dort keine Beschränkung. Ein `local`-Endpunkt
kann an einen kostenpflichtigen externen Dienst weiterleiten. Prüfe Browser,
Telefonie und weitere Integrationen separat.

**Browser.** Bildschirmfotos sind standardmäßig aktiv. Passwortfelder werden
für die Aufnahme geleert, andere Informationen können sichtbar bleiben.
Setze `LUKAS_BROWSER_BILDER=aus` oder trage in `LUKAS_BROWSER_BILDER_SPERRE`
eine kommagetrennte Domainliste ein. Prüfe Seitentext separat. Der
[Browserdienst](../../services/browser/engine.mjs) arbeitet mit sichtbarem Text
oder Selektoren. Verdeckte Bedienelemente können Probleme verursachen.

**Eingehende Anrufe.** Die Vorlage und neu eingerichtete `lukas.env` setzen
`LUKAS_TELEFON_STRENG=true`. Damit bleiben eingehende Gespräche im öffentlichen
Kontext. Ohne diese Einstellung kann ein passender privater Kontakt private
Informationen erhalten. Die eigene Nummer im Anfragepostfach dient zum Filtern.
Prüfe den [Betreiberzugang](../phone-owner-access.md), bevor du Werkzeuge
freischaltest. Das Skript behält vorhandene Einstellungen bei.

**Hostzugriff.** Hinterlege SSH-Zugänge nur bei Bedarf für einen separaten
Ausführungsserver. Mit `LUKAS_EXECUTION_BACKEND=docker` und
`LUKAS_DIRECT_SSH_COMMANDS=false` bleibt der Docker-Arbeitsbereich nutzbar,
während direkte SSH-Befehle gesperrt sind. Nur `LUKAS_DIRECT_SSH_COMMANDS=true`
erlaubt direkte SSH-Befehle. `LUKAS_HOST_EXECUTOR_ENABLED=false` sperrt
die lokale Hostausführung über `nsenter`. Direkte Host- und SSH-Befehle brauchen immer R3.
Auch `LUKAS_HOST_APPROVAL=false` senkt diese Stufe nicht.
Vom Modell angeforderte Anrufe und Rückrufpläne brauchen R2 für den genauen Auftrag.
Sperrlisten und Nummernprüfung bleiben wirksam.

**Beim Update** prüfe das SSH-Konto. Ohne `VPS_SSH_USER` verwendet Lukas
jetzt `lukas-sandbox`. Richte das Konto auf dem getrennten Ausführungsserver
ein oder gib ein vorhandenes Konto mit minimalen Rechten an. Explizite Werte
bleiben erhalten. Zugriff auf den Docker-Socket kann Root-Rechte vermitteln.

**Fremdinhalte.** Die Richtlinie prüft Not-Stopp und Werkzeugrechte.
Lesen und interne Aktionen gehören meist zu R0 oder R1. Externe oder kritische
Aktionen erfordern meist die Freigabe auf R2 oder R3. Prüfe Werkzeug und
Argumente vor der Freigabe. Nach erkannten fremden Eingaben erfordern bestimmte
R1-Aktionen zusätzlich eine Freigabe. Bei zugeordneten Chats und Aufträgen
bleibt die Markierung ohne Zeitlimit erhalten. Der
[Neustarttest](../../artifacts/api-server/scripts/check-source-marks.mjs)
prüft auch die gemeinsame Markierung anonymer Eingaben. Hier gelten standardmäßig
30 Minuten. Null setzt den Standard wieder ein. Abgerufene Zusammenfassungen und
erkannte externe Erinnerungen lösen erneut Schutz aus. Kopien können ihre Herkunft
verlieren. Prüfe vor dem Einsatz die
[Datenschutzprofile](../SECURITY-MODEL.de.md).

### Kosten

- Der [Tageszähler](../../artifacts/api-server/src/lib/daily-budget.ts) erfasst den
  Verbrauch nach Aufrufen. `LUKAS_TAGESBUDGET_WARNUNG` steht standardmäßig auf
  1.500.000 Token je UTC-Tag. `LUKAS_TAGESBUDGET_STOPP` steht auf 2.000.000 (explizit 0 schaltet ihn ab).
  Ein positiver Grenzwert kann weitere autonome Starts verhindern. Direkte
  Betreiberanfragen bleiben davon ausgenommen. Setze bei einem kostenpflichtigen
  lokalen Vermittler `LUKAS_LOCAL_BILLABLE=true`.
- Kostenpflichtige autonome Modellaufrufe brauchen einen [Monatsbetrag](../engineering/BUDGET.md#monthly-budget),
  den du in den Einstellungen erlaubst. Für feste Grenzen je Modell setzt du `LUKAS_SPEND_ACCOUNT`
  und richtest ein [getrenntes Konto](../engineering/BUDGET.md#provisioning-a-dedicated-account) ein.
  Bei unklaren Kosten bleibt die Reservierung bestehen. Mit `LUKAS_FREE_LOCAL_ROUTE`
  kannst du ein kostenloses lokales Modell freigeben. Mit `LUKAS_REQUIRE_MODEL_BUDGET=true`
  verlangst du die Freigabe auch für interaktive Modellanfragen.
- Setze getrennte Anbieter- und Infrastrukturlimits. Direkte API-Clients, Telefonie
  und Hosting können außerhalb des gemeinsamen Clients Kosten verursachen.
  Prüfe die Ablehnung vor unbeaufsichtigter Arbeit in einer getrennten Testumgebung.

## Funktionen

### Personal

- **Ziele.** Die [Autonomiefunktion](../../artifacts/api-server/src/lib/autonomy.ts)
  prüft standardmäßig alle 270 Minuten, ob Arbeit ansteht. Ohne Änderungen kann
  der Modellaufruf entfallen. [Zeitpläne](../../artifacts/api-server/src/lib/schedule.ts)
  und [Zielkriterien](../engineering/GOAL-PLANNER.md) unterstützen wiederkehrende
  Arbeit und eine ausdrückliche Abnahme. Betreiber können Antworten bewerten und korrigieren.
- **Gedächtnis.** Die [kombinierte Suche](../../artifacts/api-server/src/lib/memory-retrieval.ts)
  verbindet Text-, Vektor- und Stichwortsignale. Frühere Faktenstände bleiben als
  Verlauf erhalten. Ein [Wissensgraph](../../artifacts/api-server/src/lib/brain.ts),
  Zusammenfassungen und [geprüfte Fähigkeiten](../engineering/SKILL-EVIDENCE.md)
  fließen in spätere Aktionen ein. Rückmeldungen ändern den Modellkontext.
- **Werkzeuge.** [Spezialisierte Agenten](../../artifacts/api-server/src/lib/subagents.ts),
  [externe MCP-Werkzeuge](../../artifacts/api-server/src/lib/mcp.ts), Websuche,
  GitHub-Lesezugriffe und eine [Sandbox pro Gespräch](../../artifacts/api-server/src/lib/code-sandbox.ts)
  können bei Aufgaben helfen. Die Standardumgebung für Container braucht einen
  SSH-Host. Der Betreiber prüft vorgeschlagene Codeänderungen.
- **Kommunikation.** Dashboard-Chat, WhatsApp, E-Mail, ClickSend-SMS, [Website-Chat](../engineering/VISITOR-WIDGET.md)
  und Telefonie benötigen unterschiedliche Dienste. Eingehende SMS werden zur
  Prüfung gespeichert. Die [Telefonanbindung](../TELNYX.md) nutzt einen eigenen
  Anbieter. Prüfe Konto und Empfänger vor einer Freigabe.
- **Dashboard.** Einrichtung, Wissensimport, Website-Kennzahlen, Freigaben,
  Benachrichtigungen, Verbrauch, Zugangsdaten und Exporte findest du in der
  [React-Oberfläche](../../artifacts/lukas-ui/src/App.tsx). Beachte die Hinweise
  zusätzlich zur Systemüberwachung.

### Enterprise

[Enterprise](../../services/enterprise/README.de.md) besitzt einen eigenen Prozess
und eine eigene PostgreSQL-Datenbank. Trenne Installation und Zugangsdaten je
Kunde. Die Geschäftsführung erteilt Rechte. Administratoren dürfen Mitarbeitern
nur Agenten zuweisen, auf die sie selbst Zugriff haben. Nutze Zugangsschlüssel
oder Microsoft Entra ID. Standardmäßig gibt es keine feste Kontogrenze.
`ENTERPRISE_ACCOUNT_LIMIT` kann die Kontoerstellung begrenzen.

IMAP, ClickUp, Fathom und Markdown/Obsidian liefern Daten. Eine Person gibt
das Anlegen einer ClickUp-Aufgabe frei. Slack und Teams bieten Chatkanäle.
Der gemeinsame Modellclient verleiht keinen pauschalen Zugriff auf Personal-Werkzeuge.

### Hintergrundbetrieb

- `LUKAS_AUTONOMY_ENABLED` · `LUKAS_AUTONOMY_INTERVAL_MIN` — Erlaube autonome Arbeit und bestimme den Prüfabstand.
- `LUKAS_BACKGROUND_PAUSED` — Pausiere selbst angestoßene Arbeit. Ausdrückliche Zeitpläne, Chat und Telefonie können weiterlaufen.
- `LUKAS_SUPERVISION` · `LUKAS_REVIEW_MODELS` — Wähle ein zweites Modell zur Kontrolle. Dessen Aufrufe können Kosten verursachen.
- `LUKAS_GOAL_EVENTS_ONLY` — Lasse während einer Pause nur die überwachte Ausnahme für Zielereignisse zu. Der Not-Stopp gilt weiterhin.
- `LUKAS_STABILE_WERKZEUGE_MAX` · `LUKAS_LESE_CACHE_TTL_MS` — Begrenze die feste Werkzeugauswahl und die Speicherdauer von Leseergebnissen.
- Mit `LUKAS_ALARM_EMAIL` leitest du dringende Meldungen an eine freigegebene Adresse weiter. Dafür brauchst du Zugangsdaten für den Mailversand und einen Hintergrunddienst. Ohne die Einstellung bleiben die Meldungen im Dashboard. Der Dienst prüft alle zwei Minuten bis zu zehn offene Meldungen der letzten 24 Stunden. Zwischen zwei Sammelmails reservieren alle Prozesse an derselben Datenbank mindestens 30 Minuten Abstand. Ein Neustart erhält die Sperre. Der Posteingang bleibt offen. Bei einem Absturz oder einer unklaren SMTP-Antwort kann die E-Mail fehlen. Für reservierte Meldungen erfolgt kein automatischer Neuversand.
- Prüfe, wer das Postfach lesen kann. Die E-Mail kann private Betreffzeilen und Textauszüge enthalten. `LUKAS_DAILY_REPORT_LANGUAGE=en` wählt englische Überschriften für die Alarmmails. Gespeicherte Texte behalten ihre Sprache. [SMS-Warnungen](../engineering/SMS-DELIVERY.md) enthalten eine lokale Nummer und einen kurzen Prüfhinweis.
- Personal erstellt den Tagesbericht im Posteingang aus gespeicherten Daten. Dafür braucht es kein Modell. **Als gelesen markieren** schließt die Meldung ohne Antwort oder Freigabe. Die Modellaufrufe gehören zum vorigen Kalendertag in Berlin. Wenn die Zahlenprüfung nichts meldet, hat der Filter keine Auffälligkeit protokolliert. Das garantiert keine fehlerfreien Aussagen.
- Mit `LUKAS_DAILY_REPORT_LANGUAGE=en` erhältst du englische Überschriften und das ISO-Datumsformat. Standard ist Deutsch (`de`). Zitate und ältere Berichte behalten ihre Sprache.
- Setze `LUKAS_TAGESBERICHT_STUNDE` auf eine ganze Zahl von 0 bis 23 für die Berliner Ortszeit. Standard ist 7 Uhr. Ungültige Werte pausieren den Bericht. `LUKAS_TAGESBERICHT=off` oder `aus` schaltet ihn ab. Der Dienst prüft nach dem Start und alle 15 Minuten, ob der Bericht für den Vortag fällig ist. Das gilt auch für Tage mit 23 oder 25 Stunden. Ältere Lücken werden nicht aufgefüllt.
- Der Bericht und die Posteingangsmeldung werden gemeinsam gespeichert. Trage in `LUKAS_TAGESBERICHT_EMAIL` nur eine berechtigte Person ein. Die optionale Kopie kann Kontaktdaten, Werkzeugergebnisse, Freigabevorschauen und Gesprächsauszüge enthalten. Die Instanz, die den Bericht speichert, versucht anschließend den Versand. Bei einem Absturz oder einer unklaren Anbieterantwort kann der Bericht im Posteingang stehen, obwohl die E-Mail fehlt. Es gibt keinen automatischen Neuversand.
- `LUKAS_LOG_RETENTION_DAYS` — Lösche technische Protokolle zu Modellaufrufen und Werkzeugschritten nach so vielen Tagen, einmal täglich. Standard sind 400 Tage, der kleinste Wert ist 90. Jeder andere Wert, zum Beispiel `off`, behält alles. Gespräche, Erinnerungen, Bewertungen, Ziele, Berichte und Tageskosten werden nie gelöscht.
- `LUKAS_OWNER_NAME` · `LUKAS_EINRICHTUNG_IMPORT` — Lege anfängliche Profil- und Firmendaten fest.
- `LUKAS_WEBSITES` · `LUKAS_WEBSITES_EXTERN` · [`LUKAS_PROJECTS`](../project-context.md) · `LUKAS_PROJEKTE` — Richte Website-Analysen und Projekterkennung ein.
- `LUKAS_WIDGET_HOSTS` · `LUKAS_WIDGET_SUGGESTIONS` · `LUKAS_VERTRIEBS_CHAT_ORIGINS` · `LUKAS_PUBLIC_SOURCES` · `LUKAS_ANFRAGEN_EMAIL` — Konfiguriere Widget, optionale Folgefragen, erlaubte Chat-Ursprünge und das Anfrageziel.

## Updates und Wiederherstellung

Nutze ein Wartungsfenster. Pausiere neue Aufträge, beende laufende Schreibvorgänge
und prüfe externe Aktionen. Sichere Datenbank, `/daten`, `.env` und `lukas.env`
geschützt außerhalb des Servers. Die lokalen Archive enthalten private Daten und
sind unverschlüsselt. Halte Platz für eine zweite Datenbank und eine zusätzliche
Sicherung frei. Nutze dasselbe Benutzerkonto, Verzeichnis, Docker-Ziel und Compose-Projekt.

1. Prüfe das aktuelle Installationsskript und starte `bash install.sh` erneut.
   Es wählt die neueste stabile Version. Fehlt sie, etwa nach dem Rückzug der
   einzigen Veröffentlichung, stoppt es vor Änderungen an der Installation.
   Ältere Kopien können noch `main` wählen. Lade vor dem Update das aktuelle Skript.
   Die automatische Auswahl lehnt ältere oder abweichende Entwicklungszweige ab
   und bricht bei einem fehlgeschlagenen Vergleich ab. Ein explizites `LUKAS_REF`
   (Tag, Branch oder Commit) umgeht diese Prüfung. Nutze `LUKAS_REF=main` nur
   bewusst für die Entwicklung. Die Rückkehr zur lokalen Sicherung funktioniert
   ohne Versionsabfrage. Das Skript ermittelt den Commit, prüft die Version des geladenen
   Images, speichert dessen Prüfsumme und prüft mit installiertem `cosign` die
   Signatur. Netzwerkeinstellungen bleiben erhalten. `LUKAS_BUILD=1` baut
   das Image lokal und verwendet einen lokalen Tag.
2. Beim Imagewechsel muss die Datenbank laufen. Das Skript sichert SQL,
   Datenordner, bisherige Compose-Datei und Prüfsummen unter `./sicherungen`.
   Es behält die letzten 5 vollständigen Sätze und schützt die zugeordnete
   Sicherung. `LUKAS_SKIP_BACKUP=1` (auch `LUKAS_OHNE_SICHERUNG=1`) deaktiviert
   für diesen Wechsel die automatische Rückkehr. Beim erneuten Installieren
   desselben Images bleibt die Zuordnung erhalten. Scheitert der Start, kann
   die neue Version ausgewählt bleiben. Prüfe zuerst `docker compose logs lukas`.
3. Nur bei einer vom Skript eingerichteten Personal-Installation kannst du
   nach Prüfung neuerer Einträge zum zugeordneten Datenbankstand zurückkehren.
   Das frühere Image muss lokal vorliegen. Verwende dann
   `LUKAS_ROLLBACK=1 bash install.sh` (auch `LUKAS_ZURUECK=1 bash install.sh`).
   Ältere Archive ohne geprüfte Zuordnung brauchen eine manuelle Prüfung.
4. Das Skript sichert den aktuellen Stand und lädt die frühere Sicherung in eine
   eigene PostgreSQL-Datenbank. Es prüft offene Arbeit und vergleicht geschützte
   Einträge wie Aktionen, Zugänge, Ausgaben und Not-Stopp. Nach dem Anhalten von
   Lukas prüft es erneut und tauscht die Datenbanknamen in einer Transaktion.
   Andere Verbindungen können den Wechsel blockieren. Neuere Änderungen verbleiben
   in `lukas_archive_…` mit gesperrten Verbindungen. Im aktiven Stand fehlen sie.
   Datenordner und Zugangsdaten bleiben bestehen. Gleiche Dateien, externe
   Aktionen und Daten außerhalb der geprüften Tabellen separat ab.
5. Prüfe bei Fehlern vor dem Neustart Datenbanknamen, aktuelle Konfiguration und
   Protokolle. Lukas kann gestoppt bleiben. Prüfe nach einem Abbruch das geschützte
   Verzeichnis `.lukas-install.lock`. Verschiebe es erst, wenn kein Installer mehr
   läuft. Bewahre das Archiv auf, bis du die Wiederherstellung unabhängig geprüft
   hast. Siehe die [Prüfung vor dem Versionswechsel](../engineering/ROLLBACK.md)
   und die separate [Anleitung für Enterprise](../engineering/INDEPENDENT-REVIEW.md#recovery).

Personal zeigt für neue Einzelfreigaben die vollständige Vorschau. Über
64 KiB lehnt das System die Anfrage ab. Vor dem Update erteilte Einzelfreigaben
müssen neu angefragt werden. Prüfe längere Texte, da die Freigabedaten den
gesamten Entwurf enthalten. Bestehende Auftragsfreigaben gelten weiter.
Wenn ein Kontrollpunkt nicht gespeichert werden kann, stoppt der autonome Lauf.
Bereits ausgeführte Aktionen bleiben wirksam.

Nutze den dauerhaften Not-Stopp im Dashboard oder `/api/lukas/notstopp`.
Prüfe nach einem Neustart [Kontrollpunkte](../../artifacts/api-server/src/lib/run-recovery.ts)
und das [Aktionsbuch](../../artifacts/api-server/src/lib/action-ledger.ts).
Kläre externe Aktionen mit ungewissem Ausgang vor einer Wiederholung am Ziel.
Ein neuer Durchgang kann auf dem gespeicherten Stand aufbauen. Verlasse dich
weder auf eine exakte Wiederholung noch auf garantierte Zustellung.

Verwende bei mehreren Instanzen PostgreSQL, halte jeden Chat-Datenstrom über
seine Laufzeit auf derselben Instanz und trenne `LUKAS_ROLLE=web` und `LUKAS_ROLLE=worker`.
Der [Instanzbus](../../artifacts/api-server/src/lib/instance-bus.ts) verteilt
Stoppmeldungen. Die [Railway-Konfiguration](../../railway.json) nutzt versionierte
Migrationen vor dem Start. Probe die Wiederherstellung auf einer getrennten
Testinstallation, bevor du mit echten Kundendaten arbeitest.

## Entwicklung

Nutze eine neue Arbeitskopie mit Node.js 22.21 oder neuer und npm 10 oder neuer.
Installiere im Projektordner die festgelegten Abhängigkeiten und erstelle eine
Konfiguration in einem Ordner ohne bestehende `.env`. Prüfe vor dem Einschalten
eines Modells alle Werte.

```bash
npm ci --no-audit --no-fund
cp .env.example .env
```

**PostgreSQL.** Setze `DATABASE_URL` vor der Migration auf eine Testdatenbank.
Starte den letzten Befehl in einem zweiten Terminal.

```bash
npm run db:deploy
npm run dev:api
npm run dev:ui
```

### Lokaler Test

Öffne unter macOS das Terminal, unter Linux Bash oder unter Windows das
Ubuntu-Terminal in WSL 2. Verwende für den Einzelplatztest eine frische
Projektkopie auf einem privaten Rechner. Lass `DATABASE_URL` ungesetzt.
Führe nach der Paketinstallation `npm run build && npm run start:local`
aus. Öffne auf diesem Rechner `http://127.0.0.1:5000` im Browser. Über
`PORT` kannst du einen anderen lokalen Port wählen.

Der englische Befehl bricht vor der Migration ab, wenn `DATABASE_URL`
gesetzt ist. Das bisherige `npm run start:lokal` akzeptiert weiterhin eine
externe PostgreSQL-Verbindung und kann diese Datenbank aktualisieren.
Prüfe vorher die Einstellungen im Terminal.

PGlite speichert Daten unter `.lukas-daten/postgres`. Mit `LUKAS_PGLITE_DIR`
wählst du einen anderen Ordner. Das bisherige `LUKAS_DATENORDNER`
funktioniert ebenfalls. Nutze eine der beiden Einstellungen. Eine Änderung
wählt einen anderen Ordner aus und verschiebt keine Daten. Behalte beim
Neustart denselben Ordner bei. Beende vor dem Kopieren alle Prozesse.
Prüfe bei einer verbliebenen Sperrdatei, welcher Prozess den Ordner nutzt.
Entferne niemals die Sperre einer laufenden Instanz. Die eingebettete
Datenbank ist für einen vertrauenswürdigen Einzelplatzrechner vorgesehen.
Halte den lokalen Anschluss privat.

Schütze `.lukas-daten/postgres.zugang/geheimnisse.json` oder das
konfigurierte Verzeichnis `LUKAS_DATEN_DIR`. Sichere Datenbank und Geheimnisse
gemeinsam bei gestopptem Betrieb. PGlite-Verbindungen teilen eine Sitzung.
Nutze PostgreSQL für parallele Instanzen.

[Offline-Prüfungen](../engineering/OFFLINE-REVIEW.de.md) · [Mitwirken](../../CONTRIBUTING.md) · [Sicherheitsmeldungen](../../SECURITY.md) · [Glossar](../GLOSSARY.md)

## Browser in Personal Compose

Compose startet Playwright mit einem eigenen Chromium-Prozess, separaten
Profilen, einer Bereitschaftsprüfung und einem eigenen Netz. Der Browser
veröffentlicht keinen Port. Nur die API gehört sowohl diesem Netz als auch
dem Datenbanknetz an. Der Browser hat Internetzugang. Der Installer baut
ihn aus demselben Git-Stand wie die API. Im Repository baut
`docker compose up --build -d` beide Dienste. Plane beim ersten Start
zusätzlichen Platz und Zeit für Chromium ein.

Ein eigenes Volume enthält das zufällige RPC-Token. Nur das Startskript
des Browsers schreibt es, die API erhält Lesezugriff. Eine explizite
`LUKAS_BROWSER_URL` in lukas.env behält den externen Dienst und dessen
eigenes Token bei. Der mitgelieferte Dienst startet trotzdem. Teile das
Profilvolume nie zwischen Installationen. Es kann Anmeldungen enthalten
und ist von der Datensicherung des Installers ausgenommen. Widerrufe alte
Sitzungen nach einer Wiederherstellung und melde dich erneut an. Stoppe vor
einem Wechsel des Token-Volumes die Dienste und behalte die Datenbankvolumes.

### Recherche vor einer Aktion

Mit dem Browserdienst kann `browser_do` eine öffentliche Seite in einem
frischen Profil lesen. Verwende dafür
`{"publicRead":true,"schritte":[{"art":"oeffne","url":"https://example.org/"}]}`.
Optional folgt ein Schritt `{"art":"scrolle","anzahl":2}` (1–20).
Es gelten die Regeln von `browse_page`, auch für Links aus E-Mails.
Keine Anmelde- oder Geheimlinks verwenden. Webseiten können weiterhin
Skripte ausführen und Anfragen senden. Gemischte Lese- und Aktionspläne
werden abgelehnt. Für interaktive Schritte einen eigenen Plan mit benannter
Sitzung anfordern. Jeden Schritt vor der Freigabe prüfen, da bereits ein
Klick oder eine Tastatureingabe eine Aktion auslösen kann.
