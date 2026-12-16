# L.U.K.A.S. – technische Übergabe vom 16.12.2026

**Stand für die nächste Sitzung** · Nur auf `claude/youthful-feynman-1wpewc` arbeiten. Vor Änderungen `git status -sb` und `git log -8 --oneline` prüfen. Start war der saubere, mit origin identische Commit `76a70b793edc8ee000bdee467a5a5bdd1013f88b`. Keine bezahlten Modellaufrufe, Deployments, Änderungen an Zugängen, Merges oder destruktiven Aktionen ohne separate Freigabe. SWE bleibt zurückgestellt.

## Dateiwerkzeuge und gemeinsame Eingabeprüfung am 16.12.2026

91f897a verarbeitet auch gleichförmige Datensätze für CSV und TSV. Die lokale Dateisuite stieg von vier auf fünf bestandene Fälle. [Messwerte und Grenzen](PAWBENCH.md#datensatzexport-und-eingabeprüfung). Der Einsatz des Exportwerkzeugs im Produkt bleibt offen.

ff08a94 prüft die als Text empfangenen JSON-Argumente im gemeinsamen Kern. Personal und der geschlossene Adapter nutzen die Prüfung vor dem Werkzeugaufruf. Enterprise nutzt sie vor der Quellensuche. Doppelte Schlüssel und Zahlenüberlauf führen zur Ablehnung. Bereits vom Anbieter zu Objekten umgewandelte doppelte Schlüssel lassen sich nachträglich nicht erkennen. Diese Prüfung ersetzt keine werkzeugspezifische Schema- oder Berechtigungsprüfung.

npm run typecheck erfolgreich einschließlich 166 UI-Tests. Sieben SQL-Prüfskripte separat erfolgreich mit privaten PostgreSQL-Clustern. Der Enterprise-Regressionslauf mit PostgreSQL, Chromium bei 390 und 1440 Pixeln und lokalem Modell-Testdouble bestätigte unter anderem null ausgeführte Suchen bei mehrdeutigen Argumenten. Der erste Versuch beeinflusste die Verlaufserwartungen eines anderen Tests. Die neue Anfrage läuft jetzt nach dessen unveränderten Prüfungen. Keine vollständige Abdeckung aller Unternehmensabläufe.

## Lokale Qualitätssicherung am 16.12.2026

Ausgehend von a5595a3 wurde der Dateiablauf bis 970c670 gemessen. [Ergebnisse, Regressionen und Reproduktion](PAWBENCH.md#dateiwerkzeuge-und-wiederanlauf-am-16122026). Vier von zehn Entwicklungsaufgaben bestanden. Fehlerfreie Werkzeugaufrufe garantieren keine inhaltlich korrekte Datei. T033 wieder bei 1,0, T054 ohne gültige Kalenderdatei. Die 15 Pilotaufgaben bleiben unverändert, T104 fehlen Eingaben. Keine kostenpflichtigen Aufrufe und keine Änderungen an der Demo.

npm run typecheck erfolgreich einschließlich 166 UI-Tests. Die Datenbankprüfungen liefen zusätzlich mit je einem frischen, privaten PostgreSQL-Cluster pro Skript. Sieben erfolgreiche Prozesse ohne SKIP für Anfragen, Telefonchat, Rückrufe, Telefonhistorie, Telefonstatus, Website-Kennzahlen und Arbeitsfortschritt. Externe Dienste waren nicht Gegenstand dieses Nachweises. Rootless Docker und Linger aktiv. Benutzerprozesse beendeten die Messungen nach Ende der startenden Shell. Kein vollständiger SSH-Ausfall simuliert.

## Fortsetzung am 16.12.

- [Architekturvergleich und tatsächliche Fähigkeiten](VERGLEICH.md) sowie [Vorregistrierung, Sperrgründe und Schätzung](PAWBENCH.md). Kein kostenpflichtiger Lauf. Produktivsysteme unverändert.
- e6d33bd verbessert die Enthaltung beim lexikalischen Abruf. In einer leeren lokalen Testdatenbank mit MEMORY_SPLIT=development bzw. validation das Skript artifacts/api-server/bench/gedaechtnis-eval-sql.mjs ausführen. Je 120 synthetische Fälle aus 20 getrennten Identitäten mit sechs Fragetypen. Direkte Suche, Unicode, Ersetzung, Widerspruch, unbekanntes Feld und fehlende Identität. Beide Gruppen 120/120, zusammen 80/80 korrekte Enthaltungen, MRR@8 bei eindeutigen Zielen 1, keine veralteten Treffer. Entwicklung zuvor 0/40 Enthaltungen. Der ursprüngliche Test verbessert sich von 3/4 auf 4/4 bei unverändertem Recall. Gleiche Schablonen, Validierung inzwischen eingesehen, keine Messung mit Embeddings. Widersprüche werden abgerufen, ihre Auflösung durch das Modell bleibt offen.
- 1d51e30 sichert persönliche Enterprise-Skills durch Revisionsprüfung und Zeilensperren. Rücknahme der Vorversion, erneute Freigabe und ungültige Nutzer mit isoliertem PostgreSQL geprüft. Keine beliebig tiefe Versionshistorie.
- ac87fb3 bewahrt ungeklärte Schritte bei langen Aufträgen und verwirft doppelte Batches atomar. Wiederanlauf in zweitem Prozess nach SIGKILL geprüft. Externe Aktionen bleiben abzugleichen.
- b7b166d prüft alle Eingabedateien des Referenzstands. Unterbrechung nach 25 Prüfpunkten und Fortsetzung im getrennten tmux-Prozess ergaben 25 wiederverwendete und 125 neu geprüfte Aufgaben. Kein echter SSH-Logout getestet.
- 16bdee7 isoliert die automatischen Prüfungen. Auf diesem Host läuft lukas-docker.service mit Delegate=yes und aktiviertem Linger für lukas. Docker immer mit --context lukas-rootless aufrufen. Test als UID 65534, nur Loopback, schreibgeschütztes Root-Dateisystem, seccomp aktiv. CPU-, Speicher- und Prozessgrenzen im Container ausgelesen. npm run typecheck und der separate Dateitest bestanden.
- Enterprise-Suche in services/enterprise/sources.mjs bewertet 256 Abschnitte pro Seite im PostgreSQL-Cursor und hält fünf Kandidaten. Zeitüberschreitung wird als Fehler behandelt. Bei gleichem Titel erhalten passende Textstellen Vorrang. Integrationstest mit 501 neueren Abschnitten scheiterte vor der Änderung. Anschließend bestanden einschließlich Ausschluss des Mitarbeiters. Test mit PostgreSQL 17, lokalen Provider-Doubles, Chromium 390 und 1440 Pixel sowie Neustart. Keine vollständige Prüfung jeder Schaltfläche oder aller Mandantengrenzen.

### Lokaler Wiederholungslauf

- 31ce59d prüft die tatsächliche Bereitstellung von 135 Arbeitsbereichen mit 714 Dateien und isoliert Datenbank und Inferenz pro Aufgabe. 15 Aufgaben bleiben unvollständig.
- 34ba27b erkennt englische Werkzeugfehler in der Lernlogik. Zwei neue Tests schlugen vor der Korrektur fehl und bestehen nun. Die Klassifikation freier Texte bleibt eine Heuristik.
- d15cda7 erfasst sichtbare Runden und startet zwei frühere Entwicklungsfälle per systemd. [Ergebnisse und Einschränkungen](PAWBENCH.md). npm run typecheck inklusive 166 UI-Tests in 28 Dateien erfolgreich. Wiederholte Bewertung ohne Inferenz reproduzierte beide Ergebnisse. Kein offizieller Pilot gestartet.

## Ursprünglicher Befund und Entscheidungen


Die Ausgangsbasis umfasst 1180 versionierte Dateien. Auf dem Hetzner-Host wurden Ubuntu 24.04.5, 16 logische CPUs, 30 GiB RAM, 572 GiB frei und Node 22.24.0 gemessen. npm-Abhängigkeiten sind benutzbar. Eine frühere Ausführung von npm ci lässt sich daraus allein nicht beweisen. Der System-Docker bleibt gesperrt. Ein separater Rootless-Dienst ist einsatzbereit.

Der Startcommit lag 47 Commits vor main (41ff627). Die zum Prüfzeitpunkt erfolgreiche Railway-Enterprise-Demo war laut Deploymentmetadaten 1c893b8ab auf enterprise-demo. Ihr Controller in artifacts/api-server/src/enterprise-runtime.ts nutzt zwei Suchrunden und eine Abschlussrunde. Der Vergleich der beiden Dienstverzeichnisse ergibt elf geänderte Dateien, inklusive der in den Dienst verlagerten Runtime. Mit `git diff --stat 1c893b8ab:services/enterprise-demo 76a70b7:services/enterprise` nachvollziehbar. Die Demo wurde ausschließlich anhand von Metadaten und Git geprüft.

| Bereich | Ausführung und Grenzen |
| --- | --- |
| Personal | artifacts/api-server/src/lib/lukas-brain.ts baut Prompt und Verlauf auf, wählt Werkzeuge, verdichtet ältere Ergebnisse und verarbeitet Werkzeugbatches, Bilder und Fortschritt. work-progress.ts schützt überlappende Aufträge mit PostgreSQL-Advisory-Locks. Externe Nebenwirkungen benötigen nach Absturz weiterhin eine eigene Bestätigung. |
| Kern | lib/lukas-core/src/agent/runden.ts führt die Modellrunden aus. arbeitsschleife.ts warnt ab dem nominalen Zeit- bzw. Tokenbudget und stoppt ab 150 Prozent vor der nächsten Runde. Fehlende Usage, ein einzelner großer Aufruf und die separate Abschlussrunde verhindern eine garantierte Kostengrenze. |
| Modelle | modell/model-router.ts wählt Profile und Routen. model-client.ts serialisiert u. a. Responses, Anthropic, Google und lokale Requests. fortsetzung.ts kapselt die Fortsetzungsdaten. verbrauch/auftrag.ts schreibt Aufträge und Einzelbelege asynchron. Keine Live-Verifikation von Preisen, Ausfällen, Streaming oder Anbieterkompatibilität. |
| Enterprise | services/enterprise/server.mjs, workspace.mjs und sources.mjs prüfen Identität, Rollen, Quellzugang und Änderungen der Rechte. Dedizierte Datenbank pro Instanz einplanen. Keine nachgewiesene Mandantentrennung in einer gemeinsam genutzten Datenbank. Die Wissenssuche bewertet autorisierte Abschnitte seitenweise. Große Bestände benötigen noch einen Lasttest. |
| Workflows und Skills | flow-worker.mjs orchestriert Teilaufträge, runtime/supervision.ts prüft strukturierte Urteile und begrenzt gelernte Schritte auf eine feste Liste. Personal hat zusätzlich skill-lernen.ts, skills.ts und autonomy.ts. Kein kausaler Nachweis eines Qualitätsgewinns durch Lernen. |
| Memory | Personal kombiniert in memory-retrieval.ts Volltext, Embeddings und Lexik per RRF mit Alter und Quellengewicht. Enterprise nutzt gemeinsame lexikalische Suche, eigene Connector-Rankings und SQL-Berechtigungen. Kein Nachweis gleichwertiger semantischer Suche. |
| Oberfläche und Betrieb | Personal unter artifacts/lukas-ui, Enterprise mit index.html, workspace.js und operations.js. Browserdienst unter services/browser. Supervisor, Healthcheck, Verbrauch und Ereignisse sind vorhanden. Keine Last- oder Ausfallfreigabe. |
| Benchmark | bench/paw/turn.ts ruft den Personal-Controller mit eigenem Prompt und list_dir, read_file, write_file auf. Gemeinsame Schleife, eingeschränkte Fähigkeiten. Details in [PawBench](PAWBENCH.md). |

84e8a76 trennt Modellfortsetzungen, 484e7a4 korrigiert die Behandlung von SWE-Teilberichten, 4303447 verschiebt Schleife, Suche und Skill-Prüfungen in den Kern. Der gemeinsame Generator allein garantiert keine Gleichheit der Fähigkeiten.

## Änderungen und QA

- 7f20e55 und 9777867. Vorher bestanden die Enterprise-Tests trotz 53 fehlgeschlagener Inserts wegen fehlender Messtabellen. Die Fixture führt die Migrationen 0007 und 0013 im temporären Schema aus und fordert mindestens einen Beleg mit abgeschlossenem Auftrag. Warnungen in auftrag.ts enthalten keine rohen DB-Fehlerparameter mehr. Im letzten Browserlauf 28 verknüpfte Belege mit Eingabetokens, keine Warnung über fehlende Tabellen. Die Zahl ist laufabhängig, keine Vollständigkeitsgarantie.
- 3914190. Feste Profilroute vor dem ersten Aufruf, kein Modellfallback, keine zusätzliche Sprachpolitur und keine Erfahrungs- oder Emotionsschreibvorgänge für scopedExecutor. Ungültiges JSON, null und Arrays erreichen die Ausführung nicht. check-augen.mjs benutzt den echten Controller mit Test-Doubles für Modell und Werkzeuge.
- f8b2beb. NFC-Normalisierung der Anfrage und Kandidaten. Top-1 stieg von 4/6 auf 6/6 für sechs kontrollierte Ortsnamen mit zerlegten Unicode-Zeichen gegen zusammengesetzte Schreibweisen. Test in check-kern.mjs. check-roadmap.mjs prüft, dass doppelte IDs keinen Folgerang verschlechtern. Diese kleine Regression misst nur Zeichenvarianten.
- 84896de. Der Responses-Adapter verlor in der werkzeuglosen Abschlussrunde Quellen. Der neue Test scheiterte zuerst an der fehlenden Rückmeldung über die doppelte Suche. Nun bleiben Ergebnisse als JSON-gekennzeichnete Daten erhalten. Im Test vier Modellrunden, zwei ausgeführte Suchen, ein unterdrücktes Duplikat. Agentenqualität mit realem Modell bleibt offen.
- ENTERPRISE_MAX_MODEL_ROUNDS erlaubt 2 bis 6, Standard 3. Zusätzliche Runden nur bei komplexer Anfrage, neuen nichtleeren Quellen, gemessenem Verbrauch und Zeitreserve. 60-Sekunden-Signal und Tagesgrenzen bleiben maßgeblich. Das Ausgabelimit wird über die erlaubten Runden verteilt. Mehr Eingabetokens können Zusatzkosten erzeugen. Das Signal unterbricht einen bereits laufenden Connector nicht zwingend.

## Reproduktion

`npm run typecheck` vor und nach den Änderungen erfolgreich, darunter 28 UI-Testdateien mit 166 Tests und zuletzt 79 Kernprüfungen. Der Abhängigkeitscheck meldete 32 moderate und keine hohen oder kritischen Befunde. Klassifikation und Erreichbarkeit der moderaten Befunde bleiben offen.

Für Enterprise zuerst `node services/enterprise/build.mjs`, dann `ENTERPRISE_BROWSER_TEST=1 node services/enterprise/regression.mjs` mit DATABASE_URL ausschließlich auf einer leeren, wegwerfbaren Loopback-Datenbank. Port 18087 freihalten. Verwendet wurden ein temporärer PostgreSQL-17-Cluster aus @embedded-postgres/linux-x64 17.0.0-beta.14 und Playwright Chromium Headless Shell 1243. Die lokale Testhilfe /tmp/lukas-qa/test.sh ist flüchtig. Auf diesem Host liegen die temporär entpackten Browserbibliotheken unter /tmp/lukas-qa/libs/usr/lib/x86_64-linux-gnu.

Echte HTTP-, SQL- und Chromium-Interaktionen mit kontrollierten Testkonten. Anmeldung, Designwechsel, Abmeldung und Überbreite bei 390×844 und 1440×844. Mobil zusätzlich drei Anbieteranleitungen, Leeren des Eingabefeldes, Workflow und Diagnose. Serverprüfungen umfassen u. a. parallele Erstaktivierung, Ablauf, Rollen, Dokumentzugriff, Widerruf, Signaturen, Skill-Installation und einmalige Neustartfreigabe. Modellanbieter und externe Dienste sind Test-Doubles. Kein Test sämtlicher Schaltflächen, kein echtes iOS/Safari.

## Freigabestatus und nächste Arbeit

1. **Keine Produktionsfreigabe.** Kundengrenzen für Datenbank und Retrieval, Rechtewechsel während laufender Arbeit, Löschung einschließlich Logs und Sicherungen sowie Prompt-Injection über Quellen umfassend testen. Die Kennzeichnung als Daten allein bietet keinen vollständigen Schutz.
2. Fehler bei der Belegspeicherung als Betriebsmetrik erfassen. Volle Kostenreserve einschließlich Abschlüssen, Reviews, Wiederholungen und fehlender Usage vor einer kostenpflichtigen Freigabe umsetzen.
3. Enterprise-Wissenssuche mit Altbestand über 500 Chunks und getrennten Konten messen. Korrektur, Verfall, Quellenvertrauen und Skill-Rollback testen. Die UI-Abdeckung auf alle Rollen und Fehlersituationen ausbauen.
4. Isolierten Benchmark-Runner und Wiederanlauf nach [PawBench](PAWBENCH.md) fertigstellen. Erst danach Pilotbudget einholen. Ein belastbarer Vergleich von Autonomie, Zuverlässigkeit und Kosten pro Erfolg steht aus.

## Nachprüfung mit PostgreSQL

Alle fünf SQL-Prüfungen im flüchtigen lokalen Cluster mit separaten Datenbanken und bereinigter Prozessumgebung erfolgreich. Zur Wiederholung ADMIN_DATABASE_URL ausschließlich auf einen Wegwerfcluster setzen und die fünf Node-Skripte aus .github/workflows/pruefungen.yml ausführen.

| Skript | Prüfumfang |
| --- | --- |
| lib/db/check-migrationen.mjs | Neuinstallation und Upgrade gegen das erwartete Schema |
| artifacts/api-server/scripts/check-verbrauch-fallstudie-sql.mjs | asynchrone Belege, Archiv, Alarm, Checkpoints, Volltext |
| artifacts/api-server/scripts/check-skill-lernen-sql.mjs | Persistenz von Import, Probe und Beförderung mit kontrollierten Ergebnissen |
| artifacts/api-server/scripts/check-instanz-bus-sql.mjs | Stopp und Not-Stopp zwischen Instanzen |
| artifacts/api-server/bench/gedaechtnis-eval-sql.mjs | produktive Suche ohne Embedding-Dienst auf kontrollierten Fakten |

Der SQL-Abruf reproduzierte den [versionierten Bericht](../../artifacts/api-server/bench/results/gedaechtnis-eval.json) unverändert. 18/18 reguläre Fragen und 10/10 zuvor zurückgehaltene Fragen mit Solltreffer unter den ersten fünf, mittlerer reziproker Rang 0,963 für die regulären Fragen. Vier von vier neuen Versionen gefunden und kein ersetzter Fakt im geprüften Ergebnissatz. Nur 3/4 korrekte Enthaltungen. Der Debuglauf zeigte eine bloße Namensübereinstimmung bei einer Frage über eine andere Person. Das ist ein irrelevanter Abruf, keine gemessene Halluzination einer Antwort. Die zehn Zusatzfragen sind inzwischen eingesehen und künftig als Regression zu behandeln. Für neue Schwellenwerte einen frischen, unabhängigen Testsatz mit gleichnamigen Personen und Beziehungen verwenden.

## Budgetprüfung vom 16.12.

Der gemeinsame Modellclient kann pro Aufruf vor dem Versand einen Maximalbetrag reservieren. Der [Budgetbericht](BUDGET.md) beschreibt Aktivierung, parallele Tests, fehlgeschlagene Buchungen und Grenzen. Nur lokal getestet. Die reguläre Enterprise-Regression mit PostgreSQL, Chromium und Anbieter-Testdiensten sowie npm run typecheck inklusive 166 UI-Tests bestanden nach der Änderung. Kein Kostenkonto in Produktion angelegt.

## Belege für die unabhängige Enterprise-Prüfung

Die vorherige Kürzung einer JSON-Zeichenfolge auf 6000 Zeichen konnte letzte Quellen verlieren und ungültige Daten erzeugen. review-evidence.mjs begrenzt die serialisierten Angaben je Quelle. Bis zu drei Treffer pro Suchaufruf erhalten Quelle, Auszug und Kürzungsangabe. Weitere ausgelassene Treffer werden gezählt. Reicht der Platz auch bei kurzen Auszügen nicht, beendet der Worker den Auftrag ohne Freigabe vor der Prüferreservierung. Fehlende wesentliche Belege soll der Prüfer zurückweisen. Das tatsächliche Urteil eines externen Modells ist ungemessen.

Der Test review-evidence.test.mjs ist in die Enterprise-Regression eingebunden. Sechs Suchgruppen mit Sonderzeichen, Unicode, Kürzungen, letzte Quelle und Überschreitung der Kapazität geprüft. Die vollständige lokale Regression mit PostgreSQL, Chromium und simulierten Providerantworten lief danach erfolgreich. Der Test belegt die Struktur und Begrenzung der Daten. Eine inhaltliche Erfolgsgarantie gibt es weiterhin nicht.

## Auftragsgrenzen, Ergebnisprüfung und externe Aktionen

Stand nach 648a3c1. [Messwerte und Grenzen der Dateiüberprüfung](PAWBENCH.md). Die privaten Rohdateien bleiben außerhalb des Repositorys.

- f8c9917 und 648a3c1 prüfen die Struktur generierter Textdateien vor dem Ersetzen und blockieren unverändert fehlerhafte Eingaben im Dateibroker. Kein Nachweis einer verbesserten Modellleistung.
- e66282c ersetzt prozessweite Ergebnisreferenzen durch eine auftragsgebundene Ablage mit eigenem Schlüssel. Der Lese-Cache ist ebenfalls auftragsgebunden. Drei vorher fehlschlagende Prüfungen zeigten, dass ein Kindauftrag Cache-Einträge des Elternauftrags lesen und überschreiben konnte. Zusätzliche Tests decken parallele Ausführungen, fehlenden Kontext und verspätete Rückrufe nach Abbruch ab. Gekürzte Ergebnisse verweisen bei eingeschränkter Werkzeugliste nur auf verfügbare Abrufe. Der bestehende Coding-Adapter erhielt denselben Ablagekontext. Kein SWE-Lauf.
- e05d63b serialisiert Reservierungen identischer Aktionen in PostgreSQL. Vorher scheiterte der Paralleltest. Danach genau eine Ausführung, zwölf Wiederholungen während der offenen Reservierung gesperrt. Unklarer Anbieterstatus verhindert erneuten Start. Ausgeführte Rückrufe sind Testfunktionen. Der Schutz gilt für das Aktionsbuch und identische Fingerabdrücke. Nach erfolgreichem Abschluss bleiben beabsichtigte Wiederholungen möglich. Externe Systeme garantieren hierdurch keine genau einmalige Ausführung.
- 49f5703 prüft Belege auch nach der letzten Umformulierung. Der Test unterscheidet Mailserverannahme und Zustellung, leere Belege und blockierte oder unklare Aktionen. Die deutsche Texterkennung erfasst nur bekannte Formulierungen. Eine Zuordnung jeder Aussage zum konkreten Empfänger bei mehreren Aktionen derselben Art ist weiterhin offen.
- ec998a8 verwirft nicht angebotene Funktionen und ungültige JSON-Objekte vor dem Dispatch. Kontrollierte Modellantworten in Dashboard, Agentenkern, Telefonkanal und öffentlichem Modus geprüft. Die Prüfung deckt Werkzeugname und Argumentform ab. Die vollständige fachliche Validierung bleibt Aufgabe der einzelnen Werkzeuge.
- npm run typecheck erfolgreich einschließlich 166 UI-Tests. Die dort übersprungenen Datenbankprüfungen liefen separat mit lokalen Wegwerfclustern für Anfragen, Telefonhistorie, Website-Kennzahlen, Eigentümer-Chat, Rückrufe und Wiederaufnahme nach Prozessabbruch. Die SQL-Regression zum Aktionsbuch lief ebenfalls erfolgreich. Enterprise-Regression mit isolierten Anbieterantworten und Browsern nach der ersten Trennung der Ergebnisablage erfolgreich. Keine echten Telefonate oder Nachrichten.

## Strategiewechsel nach Fehlversuchen

487f542 ergänzt in der Dashboard- und Personal-Schleife einen Hinweis nach zwei aufeinanderfolgenden erfolglosen Runden mit identischem Werkzeugnamen und unverändertem Argumenttext. Ein weiterer identischer Aufruf wird vor dem Dispatch gesperrt. Geänderte Argumente durchlaufen weiterhin die normale Prüfung. Die Sperre gilt pro Zug und nur bei direkt aufeinanderfolgenden Fehlschlägen. Die dauerhafte Absicherung externer Aktionen bleibt davon unabhängig. Die Erkennung verwendet auch die bestehende Textheuristik und deckt semantisch gleichwertige Varianten nicht ab.

Kontrollierte Tests in check-chat-access.mjs und check-tool-batch.mjs prüften Dashboard, Agentenkern, Telefonkanal, gemischte Batches und korrigierte Argumente. npm run typecheck inklusive 166 UI-Tests sowie die isolierte Wiederaufnahmeprüfung bestanden. [Lokal gemessene Wirkung](PAWBENCH.md) bei T054 war geringerer Verbrauch ohne Lösung. Weiter offen bleibt die Generalisierung auf bisher ungesehene Aufgaben.
