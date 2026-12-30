# L.U.K.A.S.

[English](README.md) · Deutsch

[Core für eigene Anwendungen · Apache-2.0](lib/lukas-core/PORTABLE.md) · [Lizenz der App](#lizenz)

**Ein selbst gehosteter KI-Assistent für Kundenanfragen und Aufgaben, die regelmäßig anfallen.**
L.U.K.A.S. nimmt Anrufe entgegen, prüft Dokumente und bereitet Antworten vor.
Du wählst das Modell und legst fest, welche Aktionen eine Freigabe brauchen.
Im Dashboard siehst du die Kosten und offenen Entscheidungen.

> **Beispiel** · „Gleiche jeden Montag offene Anfragen mit unserer Preisliste ab.
> Entwirf Antworten, markiere fehlende Preise und warte vor jeder E-Mail auf meine Freigabe.“

**Erster Start** · [Installationshilfe herunterladen](https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/docs/operations/install.html) und lokal im Browser öffnen.
Wähle den Zugriff und kopiere den passenden Befehl für [Docker](#betrieb).
[Telegram für den privaten Chat einrichten](docs/operations/telegram.md) (optional).
[ChatGPT-Abo im Dashboard verbinden](services/chatgpt/README.de.md) (Vorschau für Textaufträge).

**Du nutzt die [iPhone-App](apps/ios/README.md)?** Verbinde deinen eigenen Server oder melde dich bei Lukas Cloud an, sofern verfügbar. [Wer bekommt einen Cloud-Rechner?](#cloud-rechner)

Entwickelt von [Issa Hareb](#unabhängige-prüfung) mit einem iPhone 13 Pro Max und gemieteten Servern.

[Installation](#betrieb) · [Funktionen](#was-er-kann) · [Ergebnisse](#benchmark-ergebnisse) · [Unabhängige Prüfung](#unabhängige-prüfung) · [Grenzen](#aktuelle-grenzen)

## Für unabhängige Prüfer und Pilotbetriebe

**[Freigabedemo selbst testen](#testbestellung)** · [30-Sekunden-Video](docs/demo/approval.mp4?raw=true)

**Fraunhofer FIT und andere Prüfstellen** · [Prüfvorschlag als PDF auf Deutsch](docs/evaluation/LUKAS-Evaluation-DE.pdf) · [English PDF](docs/evaluation/LUKAS-Evaluation-EN.pdf)

**[Direkt mit der Prüfung beginnen](docs/evaluation/START.de.md)** · Kurztest ohne Schlüssel oder Modell · [Zwölf Aufgaben für Testpersonen](docs/evaluation/USER-STUDY.de.md)

**Technische Prüfer** · [Prüfkit mit Protokollen und leeren Bewertungsbögen](https://raw.githubusercontent.com/issahareb/Lukas_autonom/326c6d365f605479994154a3cdb0fce80672096c/LUKAS-Review-Kit.zip) · [Prüfablauf und Grenzen](docs/evaluation/README.de.md)

**Pilotbetriebe** · [Mit Zeitaufwand, Fehlern und Kosten den betrieblichen Nutzen prüfen](docs/engineering/BUSINESS-PILOT.md)

Die Unterlagen stammen vom Projektteam. Eine unabhängige Beurteilung durch Fraunhofer FIT steht aus.

## Testbestellung

Führe diese Befehle in einer frischen Kopie des Repositorys mit Node.js 22.21 oder neuer und npm 10 oder neuer aus. Die ersten beiden laden Abhängigkeiten herunter. Du brauchst weder Docker noch Konto, Modellschlüssel oder Zahlungsdaten.

```bash
npm ci --no-audit --no-fund
npx playwright install chromium
npm run demo:approval
```

Öffne die angezeigte lokale Adresse. Wähle **Bestellung anfragen → Browser übernehmen** und prüfe die Lieferdetails. Bei Ablehnung bleibt der Bestellzähler auf null. Bei einmaliger Freigabe siehst du einen Eintrag im [Aktionsprotokoll](artifacts/api-server/src/lib/action-ledger.ts).

Die Anfrage und der Shop sind vorgegeben. Die [Demo](scripts/approval-demo/README.de.md) nutzt die echte Freigabelogik, die Entscheidungsrouten und Chromium mit einer temporären Datenbank. Der **E-Mail-Test** prüft Rückrufe, Subagenten und den Schutz von Zugangsdaten. Er prüft die Berechtigung, ohne jemanden anzurufen.

## Benchmark-Ergebnisse

**21. Dezember 2026 · Eigene Messungen.** Der Name führt jeweils zum Bericht.

<!-- benchmark-index -->
| Benchmark | Ergebnis | USD |
|---|---:|---:|
| [WildClawBench · GLM-5](docs/benchmarks/wildclaw-glm5-2026-12-21/README.md) | 48,435 % · 60 Aufgaben | ≈9,48 |
| [τ²-Bench · DeepSeek](docs/benchmarks/tau2-2026-12-21/README.md) | 242/278 · 87,05 % | 1,97 |
| [τ²-Bench · GPT-4.1](docs/benchmarks/tau2-2026-12-21/README.md) | 180/278 · 64,75 % | 9,73 |
| [Claw-SWE-Bench · xhigh](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md) | 277/350 · 79,1 % | 16,07 |

WildClawBench vergibt Teilpunkte. Bei τ²-Bench (Tau2-Bench, Exgentic) steht das Modell des simulierten Kunden in der Tabelle. Der Agent nutzte beide Male DeepSeek V4.1 Flash, sein Ausgabelimit änderte sich. Claw-SWE-Bench enthält technische Nachprüfungen unveränderter Patches. Die Kosten verstehen sich ohne Hosting.

[Alle Ergebnisse](https://issahareb.github.io/Lukas_autonom/) · [Daten (JSON)](benchmarks.json) · [Offline prüfen](docs/benchmarks/README.md)

## Betrieb

**Personal läuft auf Windows, macOS und Linux mit Docker.** Wähle dein System
und führe die Befehle unten im angegebenen Terminal aus.

- **Windows** · Richte [WSL 2](https://learn.microsoft.com/windows/wsl/install) und [Docker Desktop](https://docs.docker.com/desktop/features/wsl/) ein. Aktiviere die WSL-Integration für Ubuntu und öffne das Ubuntu-Terminal.
- **macOS** · Installiere [Docker Desktop für Mac](https://docs.docker.com/desktop/setup/install/mac-install/), starte die App und öffne Terminal.
- **Linux oder VPS** · Öffne eine Bash-Shell. Das [Installationsskript](install.sh) kann Docker bei Bedarf installieren.

Alle Varianten benötigen Bash, `curl` und Docker Compose ab Version 2.24.
[Enterprise wird separat eingerichtet](services/enterprise/README.de.md).

### Herunterladen und installieren

Speichere [install.sh](https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh)
mit dem folgenden Befehl in einem leeren Verzeichnis. Hast du das Skript bereits
im Projektordner, kannst du den Download überspringen.

```bash
host=raw.githubusercontent.com
repo=issahareb/Lukas_autonom
base=https://$host/$repo/main
curl -fsSLo install.sh \
  "$base/install.sh"
```

Lies das gespeicherte Skript vor dem Start. Es startet L.U.K.A.S., PostgreSQL und einen separaten Playwright-Dienst,
erzeugt Zugangsdaten und speichert sie in `.env` unter `$HOME/lukas` oder für
root unter `/opt/lukas`. Eigene Einstellungen gehören dort in `lukas.env`.

```bash
bash install.sh
```

Der Standardbefehl setzt eine veröffentlichte stabile Version voraus. Fehlt sie,
stoppt das Skript vor der Docker-Einrichtung. Nutze `LUKAS_REF=main bash install.sh`
nur, wenn du bewusst den Entwicklungsstand installieren möchtest. Lade vor
Updates das aktuelle Skript herunter. Ältere Skripte können automatisch `main` wählen.

### Erste Anmeldung und Fernzugriff

1. Sichere den Anmeldetoken, den das Terminal einmal anzeigt. Halte ihn und `.env` geheim.
2. Öffne auf demselben Rechner `http://127.0.0.1:8080`. Nutze bei einem VPS HTTPS
   oder leite in der SSH-App den lokalen Port `8080` an `127.0.0.1:8080` auf dem Server weiter.
   Lass den Tunnel offen, während du den Browser auf dem Handy nutzt.
3. Wähle Deutsch, Englisch oder die automatische Sprachauswahl. Der Assistent
   startet mit leerem Gedächtnis und fragt nach Profil und Modellanbieter.
   [Prüfe Datenflüsse und Kostengrenzen](#aktuelle-grenzen) vor der Anbindung
   eines Modells. Teste Freigaben vor dem ersten E-Mail-Versand mit einer erfundenen Anfrage.

**Eigene Domain?** Richte den DNS-Eintrag auf den Server und öffne die Ports
80 und 443. Ersetze den Beispielnamen und verwende diesen Befehl anstelle des
normalen Startbefehls. [HTTPS und Installationsoptionen](docs/operations/README.de.md#installation)

```bash
LUKAS_DOMAIN=app.example.org \
  bash install.sh
```

### Weitere Betriebsarten

- **[Docker Compose von Hand](docs/operations/README.de.md#docker-compose).**
  Setze in einer separaten Projektkopie ein zufälliges alphanumerisches `POSTGRES_PASSWORD`
  in `.env` vor dem ersten `docker compose up -d`. Behalte die Datenvolumes.
  [Compose-Datei](docker-compose.yml)
- **[Aus dem Quellcode](docs/operations/README.de.md#entwicklung).** Nutze Node.js 22.21
  oder neuer und npm 10 oder neuer. Installiere die Pakete mit `npm ci`. Für einen
  Einzelplatztest mit PGlite lässt du `DATABASE_URL` ungesetzt und führst
  `npm run build` und anschließend `npm run start:local` aus. Der lokale Standardport ist `5000`. [Lokale Daten und Updates](docs/operations/README.de.md#lokaler-test)
- **[Updates und Wiederherstellung](docs/operations/README.de.md#updates-und-wiederherstellung).**
  Sichere zuerst Datenbank, Datenordner und Zugangsdaten. Führe das geprüfte Skript
  mit demselben Benutzerkonto und denselben Optionen erneut aus. Das Skript prüft den
  alten Datenbankstand separat. Bei offenen oder abweichenden Aktionen bleibt
  der Wechsel gesperrt.

[Betriebsanleitung](docs/operations/README.de.md) · [Konfiguration](.env.example) · [Offline entwickeln](docs/engineering/OFFLINE-REVIEW.de.md) · [Ergebnisse ohne Installation prüfen](#wie-hier-geprüft-wird)

## Was er kann

- **Aufträge weiterverfolgen.** Plane Ziele, greife auf frühere Entscheidungen in
  PostgreSQL zurück und nutze gespeicherte Schritte zur Orientierung nach einem Abbruch.
  Bei einer externen Aktion mit unklarem Ausgang kann vor dem nächsten Versuch eine Entscheidung nötig sein.
  Die [Zielbilanz](artifacts/api-server/src/lib/goal-summary.ts) stellt dem gemessenen Aufwand den von L.U.K.A.S. geschätzten Nutzen gegenüber.
- **Werkzeuge einsetzen.** L.U.K.A.S. liest Dokumente, recherchiert im Web,
  beauftragt spezialisierte Agenten, führt Code in einer eingerichteten Sandbox
  aus und entwirft Antworten. Die [Berechtigungsprüfung](artifacts/api-server/src/lib/policy.ts)
  erfolgt vor der Ausführung. Das Dashboard enthält einen Not-Stopp.

### Personal im Alltag

- **[Plugins verbinden](artifacts/lukas-ui/PLUGINS.md).** 33 bekannte Dienste wie Gmail, Google Kalender, Notion, Canva und Stripe, sortiert nach dem, was zu dir passt. Jeder erklärt sich selbst, schlägt Prompts für einen neuen Chat vor und fragt vor jeder Änderung. Weitere Dienste stehen im offiziellen MCP-Register. Google braucht einmal eine eigene App, Kampagnenänderungen sind standardmäßig aus. [Google am iPhone oder PC verbinden · DE/EN](artifacts/lukas-ui/PLUGINS.md#connect-google-on-an-iphone-or-desktop).
- **[Motion-Video aus einer Webseite](docs/motion-videos.md).** Nenne im persönlichen Chat die Adresse einer Firma oder eines Produkts. Lukas analysiert das Angebot, schreibt das Skript, animiert, vertont und schneidet das MP4. Das dürfen nur Claude Opus ab 5.6 oder GPT Astra ab 6.3. Er fragt vorher und nennt das Modell unter dem Film.
- **Studio.** Im Studio kannst du über Higgsfield Bilder und Videos mit Modellen wie Nano Banana Pro, Kling und Seedance erstellen.
- **[Startseite anpassen](artifacts/lukas-ui/HOME_WIDGETS.md).** Beginne mit Vorschlägen aus deinen Repositories, Verbindungen und offener Arbeit. Sortiere Widgets und prüfe Einnahmen und Werbekennzahlen per CSV oder optionaler automatischer Übertragung. Die Karten können keine Anzeigen oder Budgets ändern.
- **[Medien sichern oder umwandeln](docs/engineering/MEDIA-EXPORT.md).** Füge im persönlichen Chat einen öffentlichen Videolink ein oder hänge einen eigenen Clip an. Speichere das Original, MP3, M4A oder MP4 ohne Modellaufruf. Bei YouTube, TikTok und Instagram muss eine direkt zugängliche Datei zum Download freigegeben sein.
- **[Video analysieren](docs/engineering/VIDEO-ANALYSIS.md).** Hänge im persönlichen Chat bis zu 128 MiB an. Wähle eine Bildauswahl, alle Bilder oder eine Detailansicht mit Ausschnitt. Lukas übergibt jede Tonspur vollständig und zeigt den Fortschritt für Bild und Ton. Dabei können viele kostenpflichtige Modellaufrufe entstehen.
- **[Quellen prüfen](docs/engineering/RESEARCH.md).** Starte einen privaten Chat mit `/research` oder `/recherche` und einer öffentlichen Frage.
  Du siehst, welche Seiten gelesen wurden, welche Links nur Suchtreffer waren und ob ein Zitat im Auszug steht.
  Es können Modellkosten entstehen. Ein passendes Zitat allein beweist keine Aussage.
- **[Meinen Tag anzeigen](docs/engineering/PERSONAL-DAY.md).** Die Startseite zeigt fällige Rückrufe, offene Freigaben und geplante
  Aufgaben in der Zeitzone deines Geräts. Im Chat nutzen `/today` (Englisch) und `/heute` (Deutsch)
  ohne weitere Angaben die Berliner Zeit. Die Übersicht braucht keinen Modellaufruf.
- **Spezialisten koordinieren.** Personal bietet [über 40 Werkzeuge](artifacts/api-server/src/lib/lukas-tool-catalog.ts)
  und [9 vordefinierte Rollen](artifacts/api-server/src/lib/subagent-profiles.ts)
  von der Recherche bis zur Codeprüfung. Über [MCP](artifacts/api-server/src/lib/mcp.ts)
  lassen sich weitere Werkzeuge anbinden. Prüfe vorab die [Zugriffsrechte der Verbindungen](docs/engineering/CONNECTOR-CONTRACTS.md).
- **Modelle je Aufgabe wählen.** Die [Modellauswahl](docs/model-routing.md) unterstützt
  externe Anbieter und lokale Endpunkte. Denktiefe und Kontextfenster können sich der
  Aufgabe anpassen. [Wie der Verbrauch gesteuert wird](docs/prompt-optimization.md)
- **Aus Rückmeldungen lernen.** Ein Wissensgraph verknüpft Fakten. Bei Änderungen
  bleiben frühere Versionen erhalten. Wiederkehrende Abläufe können zu [Skill-Entwürfen](docs/engineering/SKILL-EVIDENCE.md)
  werden. Der Betreiber startet die Prüfung. Neu gelernte Abläufe bleiben dabei aus dem Modellkontext.
  In Personal kannst du [eine Korrektur auf ein Thema beschränken oder pausieren](docs/engineering/PERSONAL-CORRECTIONS.md).
  [Prüfe die Belege](docs/engineering/VERIFIED-ANSWERS.md) oder stelle unter Skills die vorherige Version wieder her.
  Die [Emotions-Engine](artifacts/api-server/src/lib/emotion-engine.ts) leitet aus Ereignissen wie wiederholten Fehlschlägen Hinweise für den nächsten Schritt ab.
- **Kundenzusagen prüfen.** Binde WhatsApp, E-Mail, [SMS mit Zustellberichten](docs/engineering/SMS-DELIVERY.md), [Website-Chat](docs/engineering/VISITOR-WIDGET.md) oder
  [Telefonie](docs/TELNYX.md) an. Die [Zahlenprüfung](artifacts/api-server/src/lib/fact-check.ts)
  kann unbelegte Preise, Prozentsätze oder Fristen im Website-Chat ersetzen.
  Am Telefon markiert sie bereits gesprochene Aussagen zur Nachprüfung.
- **Ausgeführte Aktionen prüfen.** Bei typischen deutschen und englischen
  Versandmeldungen [prüft L.U.K.A.S. die Werkzeugbelege](artifacts/api-server/src/lib/action-receipts.ts).
  Die Annahme durch den Mailserver lässt die Zustellung offen.
  Ein [Tagesbericht](artifacts/api-server/src/lib/daily-report.ts) fasst Aktionen, Freigaben und Verbrauch zusammen.
  Bei [wiederkehrenden Fehlern](artifacts/api-server/src/lib/self-repair.ts) kann L.U.K.A.S. [Korrekturen zur Prüfung vorschlagen](docs/engineering/CODE-PROPOSALS.md).

### Cloud-Rechner

Wenn der Betreiber die Funktion aktiviert, bekommt jedes **Pro- und Max-Konto** einen eigenen isolierten Linux-Arbeitsbereich.
Gäste und Free-Konten haben keinen Rechner. Die Standardinstallation von Personal enthält diesen Cloud-Dienst nicht.

> **Im Chat mit einer angehängten CSV-Datei** · „Fasse die Umsätze pro Monat zusammen, markiere fehlende Beträge und schick mir eine Excel-Datei mit Diagramm.“

Lukas startet den Rechner bei Bedarf (2 vCPUs, 4 GB RAM) und liefert die Datei im Chat.
Vom Modell erzeugte Befehle laufen ohne Internetzugriff jeweils höchstens vier Minuten. Einen interaktiven Desktop oder einen Browser für Anmeldungen gibt es dort bisher nicht.

- **Dateien** · Nach einer Nutzungspause speichert Lukas den Stand der Festplatte bei Railway und schaltet den Rechner ab. Spätere Chats desselben Kontos können die Dateien weiterverwenden. Der Kontoexport enthält kein Abbild der Festplatte. Lade wichtige Dateien herunter, bevor du den Arbeitsbereich leerst oder dein Konto löschst. Nach 180 Tagen ohne Nutzung wird der Arbeitsbereich gelöscht.
- **Einrichtung und Kosten** · Betreiber benötigen ein [separates Railway-Projekt mit leerer Umgebung](services/cloud/README.md#a-computer-for-every-account). Railway berechnet dem Betreiber die Nutzung. Sie zählt auch zum Kontingent des jeweiligen Tarifs.

### Enterprise und weitere Optionen

- **[Private Entwicklung](docs/engineering/RAILWAY-DEVELOPMENT.md).** Optionale Railway-Sandboxes für Prototypen mit Testdaten. Der Betrieb wird separat berechnet. Geprüfte Versionen lassen sich als ZIP herunterladen.

- **Im Team arbeiten.** [Enterprise](services/enterprise/README.de.md) läuft pro Organisation
  getrennt mit Rollen und Dokumentenrechten. [Enterprise Compose](compose.enterprise.yaml)
  startet den Dienst mit eigener Datenbank. Neue reguläre Konten sind unbefristet.
  Demokonten gelten 14 Tage oder bei Testschlüsseln 48 Stunden ab erster Nutzung. Standardmäßig
  sind 40 Aufträge pro Tag, 10 pro Person und 3 gleichzeitig möglich. Das
  Kontolimit ist optional.

- **[Vorgangspanel einbetten](docs/engineering/EMPLOYEE-PANEL.md).** Bestellungen,
  Tickets und Angebote in einer internen Anwendung prüfen. Mitarbeitende melden sich
  an, wählen ein Modell und entscheiden, ob die Antwort neben dem Vorgang erscheint.

- **Enterprise ausprobieren.** [Beispielfirma erkunden](https://lukas-enterprise-demo-production.up.railway.app/demo) oder
  [eigene Testdaten nutzen](https://lukas-enterprise-demo-production.up.railway.app/demo/own). Beide Browserdemos werden beim
  Neuladen zurückgesetzt. Nur bestätigte Modellanfragen verursachen Anbieterkosten.
  Für echte Konten gibt es die [Installationsanleitung](services/enterprise/README.de.md#docker-compose).

[Funktionen und Quellcode](docs/operations/README.de.md#funktionen) · [Architektur](docs/ARCHITECTURE.de.md) · [Sicherheitsmodell](docs/SECURITY-MODEL.de.md) · [Dokumentation](docs/README.md)

## Wie hier geprüft wird

**Die Messungen stammen vom Projekt. Eine unabhängige Wiederholung steht aus.**

### Claw-SWE-Bench

**Der letzte Lauf hatte genau einen Lösungsversuch je Aufgabe.**
Beide Läufe nutzten DeepSeek V4.1 Flash.

<!-- results:claw -->
| Lauf | Erstwert | Endstand |
|---|---:|---:|
| `xhigh` | 270/350 (77,1 %) | **277/350 (79,1 %)** |
| Adaptiv | 278/350 (79,4 %) | 289/350 (82,6 %) |

**19. Dezember 2026 · Festes `xhigh`.**
Wegen technischer Fehler gab es 20 Nachprüfungen für 16 Aufgaben. Unter
korrigierten Testbedingungen bestanden 7 weitere unveränderte Patches,
**ohne weitere Modellaufrufe**. Die [350 Einzelwerte](docs/benchmarks/claw-swe-xhigh-2026-12-19/results.csv)
lassen sich nachzählen. Patches, Dialoge und Protokolle bleiben privat.

OpenRouter meldete **16,07 USD**. Die gemeinsame Tokenformel ergibt **24,37 USD**
für denselben Lauf. Beide Beträge schließen die Infrastruktur aus.
[Kosten pro Lösung](docs/benchmark-costs.md) · [Prüfprotokoll der 7 Treffer und 5 hier ausgeschlossenen Sonderfälle](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md)

**Früherer adaptiver Lauf.** Nach einer Unterbrechung durch fehlendes Guthaben
gab es 16 neue Lösungsversuche. Nur die [Gesamtergebnisse](artifacts/api-server/bench/swe/claw/results/lukas-v3-350-1.md)
sind erhalten. Mit dem gemieteten Server gingen die Einzelbelege verloren.

Der [veröffentlichte Vergleich](https://claw-swe-bench.github.io/) mittelt 3 Läufe
mit festem `xhigh`. Für L.U.K.A.S. lässt sich daraus kein Rang ableiten. Die
[7/7 eigenen Python-Aufgaben](artifacts/api-server/bench/swe/smoke/result.md)
sind ein Funktionstest mit einsehbaren Tests und Lösungen.

### τ²-Bench

L.U.K.A.S. nutzte DeepSeek V4.1 Flash als Agenten für Handel, Flugreisen und
Telekommunikation. Mit DeepSeek V4.1 Flash als simuliertem Kunden löste es
**242/278 (87,05 %)** für **1,97 USD**. Mit GPT-4.1 als Kunden waren es
**180/278 (64,75 %)** für **9,73 USD**. Die Nenner enthalten jeweils 1 und 2
unbewertete Fälle. Auch das Ausgabelimit des Agenten änderte sich. Der Vergleich
mit Stampim und den öffentlichen Exgentic-Ergebnissen ist inoffiziell.
[Bericht und Vergleich auf Englisch](docs/benchmarks/tau2-2026-12-21/README.md) · [Beide Läufe je Aufgabe](docs/benchmarks/tau2-2026-12-21/cases.csv)

### WildClawBench

**Dritter Lauf mit GLM-5.** L.U.K.A.S. erreichte mit Brave-Suche und zusätzlichen
Medienwerkzeugen im Mittel **48,435 % über 60 Aufgaben**. Alle 12 Nullwertungen
zählen mit, darunter 3 Zeitüberschreitungen. Die erfassten Modellkosten und die
Suche zum Listenpreis ergeben **9,48 USD**. Mit einer noch offenen Anfrage liegt
die Obergrenze bei **9,662423 USD**. Der Bericht dokumentiert die technischen
Nachprüfungen und den Ersatz für den Audioprüfer.
[Bericht und Kosten auf Englisch](docs/benchmarks/wildclaw-glm5-2026-12-21/README.md) · [Wertungen im Vergleich](docs/benchmarks/wildclaw-glm5-2026-12-21/results.csv)

**Vorheriger Lauf mit GLM-5.** L.U.K.A.S. erreichte im zweiten eigenen Lauf
**46,508 % über alle 60 Aufgaben**. Im ersten Lauf waren es 33,045 %.
Die Modellkosten inklusive Prüfern und unterbrochenen Versuchen betrugen
**9,50 USD**. Bei einer Aufgabe wechselte der Audioprüfer. Fünf Aufgaben
wurden nach einer technischen Unterbrechung neu gestartet. Mit dem gemeldeten
[Ausfall der Tonbewertung](https://github.com/InternLM/WildClawBench/issues/65)
wären es rechnerisch 45,922 %. Die [unabhängige Prüfung](https://github.com/InternLM/WildClawBench/issues/68)
ist angefragt. Ein offizieller Rang steht aus.
[Bericht und Methodik auf Englisch](docs/benchmarks/wildclaw-glm5-2026-12-20/README.md) · [Alle 60 Wertungen](docs/benchmarks/wildclaw-glm5-2026-12-20/results.csv)

### Grok 4.7

Simulierte Geschäftsentscheidungen. Die Ersparnis bezieht sich auf die
**API-Kosten je richtiger Antwort** gegenüber Grok mit eigenen Datenabrufen.
Die Kosten falscher Entscheidungen zählen mit.

<!-- results:grok -->
| Richtig | Lauf 1 | Lauf 2 |
|---|---:|---:|
| Grok | 196/200 | 82/90 |
| Vorabruf | 195/200 | 81/90 |
| L.U.K.A.S. | 196/200 | 80/90 |

**[Lauf 1](docs/benchmarks/grok-4.7/README.de.md)** prüfte 100 Fälle mit bekannten
Datensätzen zweimal. Die Aufrufe sanken von 600 auf 200. Die Ersparnis betrug
**28,0 %** gegenüber Grok und statistisch unsichere **2,66 %** gegenüber dem einfachen
Vorabruf. Die gesamte Bearbeitungszeit stieg um **5,6 %**.

**[Lauf 2](docs/benchmarks/grok-4.7-dynamic/README.md)** nutzte eine experimentelle
Erweiterung für dynamische Fälle. Nach einem Abbruch wurde ein neuer Durchgang
abgeschlossen. Über alle 90 Fälle lag Grok um 2 Treffer vorn. Pro richtiger Antwort
sparte L.U.K.A.S. **26,5 %** gegenüber Grok und statistisch unsichere **2,5 %**
gegenüber dem einfachen Vorabruf.

**Teilmenge aus Lauf 2** · Bei Auswahl oder Änderung erzielten Grok und L.U.K.A.S.
je **56/60** Treffer, der einfache Vorabruf **54/60**. Der vorab festgelegte
Hauptvergleich mit dem einfachen Vorabruf ergab eine statistisch unsichere
Ersparnis von **4,4 %**. Die **31,8 %** Ersparnis gegenüber Grok gelten nur für
diese Teilmenge. [Einzelentscheidungen](docs/benchmarks/grok-4.7-dynamic/decisions.csv)

### Zuverlässigkeit

[Drei parallele Prüfungen](docs/engineering/six-hour-checks/README.md) über 6 Stunden
umfassten Zugriffsrechte und 36 geplante Neustarts. Die 65.754 HTTP-Antworten
enthalten 22.823 erwartete Ablehnungen und Konflikte. Die [Beobachtungen](docs/engineering/six-hour-checks/observations.csv)
beruhen auf Testdaten. Verfügbarkeit im Betrieb, Spitzenlast und Wiederherstellung
nach Serververlust bleiben offen. [Testabdeckung und Gedächtnis](docs/benchmarks/README.md#engineering-checks)

### Zahlen offline prüfen

Mit Python 3.11 oder neuer kannst du im Projektordner beide READMEs prüfen und
die veröffentlichten Tabellen nachrechnen. Das geht offline, ohne API-Schlüssel,
Docker oder Modellaufrufe.

```sh
python3 scripts/check_docs.py
```

[Aussagekraft der Prüfung](docs/benchmarks/README.md) · [Anfrage zur unabhängigen Auswertung](https://github.com/TokenRhythm/claw-swe-bench/issues/5)

## Unabhängige Prüfung

[Unterlagen zur externen Evaluation](docs/engineering/FIT-REVIEW.de.md) · [Ubuntu-Dauertest](docs/engineering/UBUNTU-30-DAYS.de.md)

[Benchmark per Link vorbereiten](https://issahareb.github.io/Lukas_autonom/prepare/) unter Windows, macOS und Linux.
Der Starter lädt und prüft die Quelldateien für Claw-SWE, τ² oder WildClaw ohne
Konto, API-Schlüssel oder Modellaufruf. Hier findest du die [Anleitung](bench/README.md)
und kannst [dein eigenes Modell anbinden](bench/REVIEW.md). Ausführung und Bewertung folgen separat.
Du kannst auch [öffentliche Fragen im JSON- oder JSONL-Format vorbereiten](https://issahareb.github.io/Lukas_autonom/prepare/#questions),
etwa von GitHub oder [Hugging Face](https://issahareb.github.io/Lukas_autonom/prepare/#ifeval).
Dabei wird kein fremder Code ausgeführt. Wenn du nur den Projektlink hast,
[kannst du eine Datei aus dem aktuellen Stand auswählen](https://issahareb.github.io/Lukas_autonom/prepare/#project).

Ich bin [Issa Hareb](https://issahareb.me). Ich entwickle und betreue L.U.K.A.S.
eigenständig und ausschließlich über mein iPhone 13 Pro Max. Ich habe keinen
eigenen Rechner oder Server. Mit begrenztem Budget nutze ich Cloud-Umgebungen
und gemietete Server.

Besonders schwierig ist es, lange Läufe zu überwachen und alle Nachweise zu
sichern, bevor ein Mietserver wegfällt. Ich würde mich freuen, wenn ein
unabhängiges Team den [festgelegten Adapter](artifacts/api-server/bench/swe/claw/README.md)
testet und die Ergebnisse jeder Aufgabe einschließlich der Fehlschläge unter eigenem Namen veröffentlicht.

Das [Prüfprotokoll](docs/benchmarks/README.md#independent-run) beschreibt den Ablauf.
Ein Pilot mit `verified_mini_50` deckt nur Python ab. Für einen vollständigen Vergleich
braucht es 3 komplette Läufe mit festen Einstellungen. Echte Läufe erfordern ein separates Budget.

## Aktuelle Grenzen

- **Datenschutz.** Beim Selbsthosting betreibst du die Anwendung selbst. Externe
  Anbieter können Anfragen, Dokumente und Browserbilder erhalten. Mit
  `LUKAS_BROWSER_BILDER=aus` stoppst du die Bilder. Seitentext kann den Server weiterhin verlassen.
- **Fremdinhalte.** PostgreSQL speichert pro zuordenbarem Chat oder Auftrag
  eine Schutzmarkierung über Neustarts hinweg. Andere Kontexte teilen eine
  Schutzmarkierung. Bestimmte Aktionen erfordern bei zugeordneten Chats und Aufträgen
  ohne Zeitlimit eine zusätzliche Freigabe. Für die gemeinsame Markierung gelten standardmäßig 30 Minuten. Eine lückenlose Herkunftshistorie fehlt.
- **Firmenwissen.** Neue Einträge und Importe sind zunächst intern. Du bestimmst,
  welche Inhalte Kunden sehen dürfen. Prüfe ältere Einträge gesondert. Bestehende
  Freigaben bleiben beim Update erhalten. Ein Widerruf wirkt für neue Anfragen.
  Bereits versendete Daten lassen sich dadurch nicht zurückholen.
- **Kosten.** Von sich aus arbeitet Lukas nur kostenpflichtig, wenn du einen [Monatsbetrag](docs/engineering/BUDGET.md#monthly-budget) erlaubst.
  Bei diesem Betrag hört er auf und meldet wartende Aufträge.
  Alternativ kannst du ein kostenloses lokales Modell freigeben. Direkte Anfragen können weiterhin Geld kosten.
  Richte [Limits beim Anbieter](docs/operations/README.de.md#vor-der-anbieterwahl) separat ein.
- **Absicherung.** Eine unabhängige Sicherheitsprüfung und eine Wiederherstellungsprobe
  mit der Produktionsdatenbank stehen aus. Nutze zur Erprobung Testdaten. [Sicherheitsrichtlinie](SECURITY.md) ·
  [Prüfung und Wiederherstellung](docs/engineering/INDEPENDENT-REVIEW.md)

## Lizenz

Die [Hinweise zu Auslieferung, Quellcode und Videoanalyse](DISTRIBUTION.md)
beschreiben die Bezugswege je Version. Bei einer direkten npm-Installation
FFmpeg und FFprobe zusammen installieren und im PATH bereitstellen oder FFMPEG_BIN auf
den absoluten Programmpfad setzen. Die Standardcontainer bringen das
Debian-Paket und dessen FFmpeg-Quellarchiv mit.

Entwickelt von **Issa Hareb** ([issahareb.me](https://issahareb.me)).
Der [Core](lib/lukas-core/README.de.md) steht unter [Apache-2.0](lib/lukas-core/LICENSE).
Mit `npm run pack:core` erhältst du nach `npm ci` die [eigenständig nutzbaren Module](lib/lukas-core/PORTABLE.md)
für die Integration in eigene Produkte. Beachte den [Core-Hinweis](lib/lukas-core/NOTICE).

Die vollständige App und Enterprise bleiben unter [AGPL-3.0-only](LICENSE).
Die Namensnennung nach Abschnitt 7(b) ist gemäß [NOTICE](NOTICE) zu erhalten.
Für Drittmaterial, Namen, Logos und Medien gelten eigene Bedingungen, auch für [Manrope](artifacts/lukas-ui/public/fonts/OFL-Manrope.txt).

Einige technische Notizen, Bezeichner und Modellanweisungen sind weiterhin auf Deutsch.
[Mitwirken](CONTRIBUTING.md) · [Glossar](docs/GLOSSARY.md)
