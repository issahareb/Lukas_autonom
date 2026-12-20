# L.U.K.A.S.

*[English](README.md) · Deutsch*

Ein selbst gehosteter, zielgetriebener KI-Agent. Er hat ein dauerhaftes
Gedächtnis, rund 40 Werkzeuge, ein Team von Subagenten, ein Dashboard zur
Kontrolle, Telefon- und Vertriebskanäle — und einen Kontrollpunkt aus Code, der
entscheidet, was davon ohne Rückfrage laufen darf.

Dieses README beschreibt, was **da ist** (Stand: Dezember 2026). Was fehlt,
steht unter [Aktuelle Grenzen](#aktuelle-grenzen) — mit derselben Sorgfalt.

**WildClawBench mit GLM-5.** L.U.K.A.S. erreichte im zweiten eigenen Lauf
**46,508 % über alle 60 Aufgaben**. Im ersten Lauf waren es 33,045 %.
Die Modellkosten inklusive Prüfern und unterbrochenen Versuchen betrugen
**9,50 USD**. Bei einer Aufgabe wechselte der Audioprüfer. Fünf Aufgaben
wurden nach einer technischen Unterbrechung neu gestartet. Mit dem gemeldeten
[Ausfall der Tonbewertung](https://github.com/InternLM/WildClawBench/issues/65)
wären es rechnerisch 45,922 %. Die [unabhängige Prüfung](https://github.com/InternLM/WildClawBench/issues/68)
ist angefragt. Ein offizieller Rang steht aus.
[Bericht und Methodik auf Englisch](docs/benchmarks/wildclaw-glm5-2026-12-20/README.md) · [Alle 60 Wertungen](docs/benchmarks/wildclaw-glm5-2026-12-20/results.csv)

**Claw-SWE-Bench.** In einem eigenen Lauf mit adaptiver Denktiefe löste Lukas
zunächst **278/350 (79,4 %)**. Nach der Wiederholung von 16 Aufgaben wegen
aufgebrauchten OpenRouter-Guthabens waren es **289/350 (82,6 %)**. Patches,
Transkripte und einzelne `report.json` gingen mit dem Mietserver verloren.
Nur Summen blieben erhalten. Die Rangliste mittelt drei Läufe mit festem
`xhigh`. Daraus lässt sich hier kein Rang ableiten.
[Ergebnisse und Kosten](#wie-hier-geprüft-wird) · [Adapter einrichten](artifacts/api-server/bench/swe/claw/README.md) · [Unabhängige Auswertung angefragt](https://github.com/TokenRhythm/claw-swe-bench/issues/5)

**Warum ich um eine unabhängige Prüfung bitte.** Ich entwickle und betreue
L.U.K.A.S. ausschließlich von meinem iPhone 13 Pro Max aus. Ich arbeite
unabhängig und mit begrenzten Mitteln. Ich habe weder einen Laptop noch
einen Desktop-PC oder eigene Server. Für Builds, Tests und Benchmarks nutze
ich Cloud-Umgebungen und gemietete virtuelle Server.

Das erschwert es mir, lange Läufe zu überwachen, sie nach Unterbrechungen
fortzusetzen und alle Einzelergebnisse zu sichern. Ich wäre einem unabhängigen
Team sehr dankbar, wenn es den Adapter nach dem Standardverfahren von
Claw-SWE-Bench testen und die Ergebnisse pro Aufgabe veröffentlichen würde.
Hier ist mein [Bericht zum Lauf mit festem `xhigh`](docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md).

**Geschäftsfälle mit Grok 4.7.** L.U.K.A.S. holte Fall und Regel vor dem
Modellaufruf und sparte so **28,0 % Modellkosten pro richtiger Entscheidung**.
Beide Varianten lösten **196 von 200** Durchgängen richtig (100 synthetische
Fälle, jeweils zweimal). Die Modellaufrufe sanken von 600 auf 200. Bekam Grok
dieselben Daten fertig vorbereitet, blieben 2,7 % Ersparnis. Dieser kleine
Unterschied kann Zufall sein.
[Ergebnisse, Grenzen und Offline-Prüfung](docs/benchmarks/grok-4.7/README.de.md)

Entwickelt von **Issa Hareb** ([issahareb.me](https://issahareb.me)). Jede Installation beginnt frisch: keine Erinnerungen, keine Firma, keine fremde Telefonnummer. Beim ersten Start fragt ein Einrichtungsassistent, wer ihn betreibt.

> **Sprachen**
> Dashboard und Enterprise bieten Deutsch, Englisch und automatische
> Sprachwahl. Das Installationsskript übernimmt die Systemsprache oder
> `LUKAS_INSTALL_LANG`. Teile der technischen Dokumentation, Kommentare und
> Modellanweisungen sind deutsch.
> [Mitwirken](CONTRIBUTING.md) · [Betriebsanleitung](docs/engineering/OFFLINE-REVIEW.de.md) · [Englisches Glossar](docs/GLOSSARY.md)

## Lizenz

Der eigene Quellcode dieses Repositories steht unter der GNU Affero General Public License, Version 3.0 (nur diese Version). Siehe [LICENSE](LICENSE).

Drittmaterial bleibt unter den jeweils dafür geltenden Bedingungen. Das mitgelieferte Manrope-Fontpaket steht unter der [SIL Open Font License 1.1](artifacts/lukas-ui/public/fonts/OFL-Manrope.txt). Namen, Logos und Medien werden durch die Lizenz des Quellcodes nicht neu lizenziert. Nach Abschnitt 7(b) muss die Urhebernennung erhalten bleiben; siehe [NOTICE](NOTICE).

---

## Was ihn von einem Chatbot unterscheidet

**Er arbeitet weiter, wenn niemand zusieht.** Standardmäßig alle 4,5 Stunden
(`LUKAS_AUTONOMY_INTERVAL_MIN`) fragt `lib/autonomy.ts`, ob es etwas zu tun
gibt: aktive Ziele, neue Antworten, Ereignisse. Gab es seit dem letzten Lauf
keine Änderung, wird gar nicht erst gedacht. Optional weckt ihn die Datenbank
selbst: Trigger auf Zielen, Freigaben und Antworten melden Änderungen nach dem
Commit, gebündelt und gedrosselt ([intelligence-v2](docs/intelligence-v2.md)).

**Er entscheidet selbst, womit.** Es gibt keine "Recherche-Schleife" und keine
"YouTube-Schleife". Es gibt eine Schleife, die Ziele liest und Lukas fragen
lässt: woran arbeite ich jetzt, und mit welchem Werkzeug?

**Er hat keine feste Rundenzahl.** Braucht eine Aufgabe zwanzig Befehle, macht
er zwanzig. Gegen Im-Kreis-Laufen hilft ein Hinweis, keine Bremse
(`lib/arbeitsschleife.ts`); die Grenzen sind ein Token- und Zeitbudget pro Zug
und ein Tagesbudget (`lib/tagesbudget.ts`).

**"Erledigt" sagt nur, wer es belegen kann.** Die fertige Antwort wird gegen
die tatsächlichen Werkzeugaufrufe geprüft (`lib/erfolgsbeleg.ts`): "Mail ist
raus" ohne erfolgreichen Versand wird korrigiert. Mit `LUKAS_SUPERVISION=true`
prüft zusätzlich ein **anderes** Modell das Ergebnis autonomer Läufe, bevor es
als erledigt gilt (`lib/autonomy-review.ts`, `lib/supervision.ts`).

**Zahlen an Kunden brauchen eine Quelle.** Website-Chat und Telefon sprechen
ohne Freigabe pro Nachricht mit Fremden. Jeder Satz mit Preis, Prozent oder
Frist wird geprüft, bevor er hinausgeht: Jede Zahl muss im freigegebenen
Firmenwissen oder in den Worten des Besuchers stehen, sonst ersetzt ein
ehrlicher Satz die Zusage (`lib/faktenpruefung.ts`). Am Telefon ist der Satz
schon gesprochen; dort wird er zur Nachkontrolle markiert.

**Ein Tagesbericht aus Datenbankzeilen, nicht aus einem Modell.** Jeden Morgen
liegt im Posteingang des Dashboards ein kurzer Bericht über den Vortag: Aktionen
mit Wirkung nach außen und ihr Ausgang, Freigaben, wie viele Kundengespräche ohne
Freigabe liefen, was die Faktenprüfung abgefangen hat, und der Modellverbrauch
(`lib/tagesbericht.ts`). Die Idee kam aus einem Leserkommentar.

**Er sieht, was er tut.** `browser_do` bedient Seiten in einer dauerhaft
angemeldeten Browser-Sitzung und schickt ein Bildschirmfoto zurück — der Text
einer Seite verrät nicht, ob ein Cookie-Banner über dem Knopf liegt.

---

## Was er kann

| Bereich | Konkret | Wo |
|---|---|---|
| **Gedächtnis** | Erinnerungen, Ziele, Tagebuch, Episoden, Gefühle in Postgres; hybrider Abruf — deutsche Volltextsuche mit Wortstamm (GIN-Index), Einbettungen und Stichwortnähe, per Rangfusion (RRF) vereint; versionierte Erinnerungen (eine ersetzte Angabe bleibt als Geschichte, gilt aber nicht mehr); Verdichtung langer Verläufe; ein Graph aus Knoten und Kanten, als Obsidian-Vault exportierbar; Konsolidierungs-Worker | `lib/memory-*.ts`, `lib/gehirn.ts`, `lib/consolidation-worker.ts` |
| **Lernen** | Jeder Werkzeugaufruf hinterlässt seinen Ausgang; ab drei Fehlschlägen steht im Prompt, **woran** es lag. Antworten lassen sich im Chat bewerten, Korrekturen fließen zurück. Mit Supervision: gelernte Prüf-Checklisten (2–5 Schritte), erst nach mehrfacher Bestätigung wiederverwendet. **Skills**: bewährte Abläufe als wiederverwendbare Anleitung — im Prompt nur Name und ein Satz, die Anleitung bei Bedarf (`skill_lesen`); Lukas entwirft nur, der Betreiber gibt frei. **Neue Skills lernen**: täglich werden Abläufe, die mindestens dreimal mit denselben Werkzeugen erfolgreich waren, zu einem Entwurf verdichtet (wann, Eingaben, Voraussetzungen, Ablauf, Fertig-Kriterium, Fehlerfälle); `SKILL.md`-Dateien (offenes Format von Claude, Hermes, OpenClaw) lassen sich per Link oder Text importieren, auch durch Lukas selbst (`skill_importieren`). Geheimnisse werden entfernt, verdächtige Anweisungen markiert. Auf der Seite **Skills** (Wissen) wird ein Entwurf erprobt: nach 2 erfolgreichen Läufen aktiv, nach 2 gescheiterten zurück in den Entwurf; aktive Skills mit schwacher Quote werden markiert | `lib/lernen.ts`, `lib/reflection.ts`, `lib/supervision.ts`, `lib/skills.ts`, `lib/skill-lernen.ts` |
| **Gefühle** | Aus dem Anlass abgeleitet statt benannt; jedes Gefühl trägt eine Folge für das nächste Handeln | `lib/bewertung.ts`, `lib/emotion-engine.ts` |
| **Web** | lesen (`browse_page`), **bedienen** (`browser_do`), suchen, abrufen — über einen eigenen Browser-Dienst auf Railway, ohne VPS | `lib/browser*.ts`, `services/browser` |
| **Code** | Sandbox pro Gespräch und Shell auf dem Droplet (beides über SSH), GitHub lesen und durchsuchen, Änderungsvorschläge, die der Betreiber im Dashboard annimmt | `lib/code-sandbox.ts`, `lib/github.ts`, `lib/proposals.ts` |
| **Kommunikation** | Dashboard-Chat (SSE), WhatsApp, E-Mail lesen und senden (mit Freigabe), SMS über ClickSend (ein- und ausgehend) | `routes/*`, `lib/sms.ts`, `lib/email.ts`, `lib/whatsapp.ts` |
| **Telefon** | Ein- und ausgehende Anrufe über Twilio oder Telnyx mit OpenAI-Realtime-Stimme; Gesprächsnotizen und Telefonanfragen im Dashboard; Rückrufliste; eigener Owner-Zugang mit Gesprächsauftrag; Diagnose und Webhook-Reparatur. Zugangsdaten und Nummer kommen nur aus den eigenen Umgebungsvariablen; ohne sie zeigt das Dashboard eine Anleitung und den Knopf **„Mit Lukas einrichten“**, der Lukas Schritt für Schritt durch die Anbindung führen lässt (`telefon_einrichtung`) | `lib/telefon*.ts`, `lib/ai/live-session.ts`, `lib/rueckrufe.ts` |
| **Vertrieb** | Website-Chat (Widget für die eigene Seite) und Geschäftsanrufe mit einem gemeinsamen Vertriebs-Playbook: Bedarfsanalyse, Einwandbehandlung, Preisfestigkeit, echte Preise und Belege, rote Linien. Eine Kontaktkarte, die der Besucher selbst abschickt. Schlagfertige Persona, die themenfremde Fragen mit einem Konter zurück zum Geschäft lenkt | `lib/vertrieb.ts`, `lib/telefon-geschaeft.ts`, `routes/public.ts` |
| **Team** | neun Subagenten mit eigenen Profilen — Macher, Rechercheur, Ideenprüfer, Analyst, Texter, Code-Prüfer, Entwickler, Fehleranalyst, Sammler | `lib/subagents.ts` |
| **Modelle** | Routing nach Aufgabenprofil (schnell, allgemein, Begründung, Code, langer Kontext) über OpenAI, Anthropic, Google, OpenRouter oder ein lokales OpenAI-kompatibles Modell, je Aufgabe im Dashboard wählbar; Prompt-Cache, Verbrauchsbeleg pro Aufruf, Ausweichmodelle | `lib/ai/model-router.ts`, `lib/ai/model-client.ts`, [docs/modellrouting.md](docs/modellrouting.md) |
| **Kosten** | Verbrauch pro Auftrag, Kanal und Modell mit Cache-Anteil; Wochenbericht; Tagesbudget mit Warnung und optionalem Stopp. Werkzeugsatz bleibt pro Unterhaltung stabil, damit der Prompt-Cache auch zwischen zwei Nachrichten trifft; eigener Cache-Schlüssel je Kanal und je Telefonnotiz. Lese-Cache für idempotentes Lesen (5 Min., jede Aktion mit Wirkung leert ihn); gekürzte Werkzeugergebnisse bleiben per Referenz lesbar (`lies_ergebnis`) statt neu geholt zu werden; autonome Läufe ohne einen erfolgreichen Arbeitsschritt werden deterministisch abgelehnt, vor jeder bezahlten Prüfung; die Denktiefe steigt nur nach zwei gescheiterten Runden in Folge; das Kontextfenster beginnt bei jeder Aufgabe klein und wächst in zwei Stufen (2×, 4×) nur, wenn die Aufgabe zeigt, dass sie mehr braucht — ein gekürztes Ergebnis wird nachgelesen, das Fenster schneidet ab, zwei Fehlrunden, lange Arbeit —, die nächste Aufgabe beginnt wieder klein | `lib/verbrauch-*.ts`, `lib/tagesbudget.ts`, `lib/werkzeug-auswahl.ts` |
| **Ziele & Zeitpläne** | Ziele tragen ein prüfbares Abnahmekriterium (`erledigt_wenn`); *erledigt* ohne Nachweis wird abgelehnt. **Zielbilanz**: jeder Arbeitsgang, der ein Ziel berührt, wird ihm zugeordnet; so zeigt jedes Ziel seinen gemessenen Aufwand (Arbeitsgänge, Modellaufrufe, Tokens, Modellzeit, Abnahmen) neben dem Nutzen, den Lukas beim Abschluss angibt. Das Autonomie-Briefing zeigt den Aufwand je Ziel und erlaubt ausdrücklich, ein teures Ziel ohne prüfbares Ergebnis aufzugeben (`lib/ziel-bilanz.ts`). Daueraufträge: täglich, werktags, wöchentlich oder alle N Minuten (≥ 15) in der Zeitzone des Auftrags, sommerzeitfest, genau einmal auch bei gleichzeitigen Takten. Checkpoints je Werkzeugschritt: ein abgerissener Lauf sagt dem nächsten, was schon passiert ist | `lib/zeitplan*.ts`, `lib/lauf-wiederaufnahme.ts`, `routes/plaene.ts` |
| **Kontrolle** | Globaler Not-Stopp (dauerhaft in der Datenbank, ein Klick im Dashboard): hält alle Werkzeuge mit Wirkung und jede selbst gestartete Arbeit an, Lesen bleibt. Aktionsbuch für Werkzeuge mit Außenwirkung: vorher reserviert, nachher abgeschlossen; was unterbrochen wurde, gilt als *unklar* und wird erst nach Klärung durch den Betreiber wiederholt. Dringende Meldungen gehen zusätzlich als gebündelte Mail an eine feste Adresse (höchstens alle 30 Min.) | `lib/notstopp*.ts`, `lib/aktionsbuch.ts`, `lib/alarm.ts`, `routes/notstopp.ts` |
| **Websites** | Besucher- und Anfragezahlen eigener Websites (`LUKAS_WEBSITES`) und fremder Auswertungen (`LUKAS_WEBSITES_EXTERN`) als Werkzeug und im Dashboard | `lib/websites.ts`, `lib/website-kennzahlen.ts`, `routes/website-analytics.ts` |
| **Einrichtung** | Animierter Assistent beim ersten Start: Name, selbstständig oder privat, Erinnerungen aus ChatGPT, Claude, Gemini & Co. übernehmen (mit fertigem Export-Prompt je KI), Firmenwissen aus Webseite, Datei oder Text. Menü **Firmenwissen** zum nachträglichen Pflegen und Importieren — auch „im Chat beibringen“. **Einstellungen**: Profil, vollständiger Export, Import einer Lukas-Sicherung, Zurücksetzen des Persönlichen | `routes/einrichtung.ts`, `lib/sicherung.ts`, `lib/firmenwissen-import.ts`, `pages/einrichtung.tsx` |
| **Erweiterung** | fremde MCP-Server, OAuth 2.1 mit PKCE, Discovery, Dynamic Registration | `lib/mcp.ts` |
| **Selbstheilung** | wiederkehrende Fehler werden erkannt, analysiert und als Vorschlag vorgelegt | `lib/selbstheilung.ts` |

**Dashboard** (`artifacts/lukas-ui`): wie eine App gebaut — Übergänge und
Morphs zwischen den Seiten, Cockpit mit Kennzahlen und Verlauf, Posteingang
"Wartet auf dich", Not-Stopp-Schalter, Befehlspalette (⌘K), Gehirn-Ansicht im Vollbild,
Telefonanfragen, Freigaben, Meldungen, Zugänge, Hell- und Dunkelmodus.

---

## Sicherheit in fünf Sätzen

1. **Ein Sprachmodell ist niemals ein Autorisierungsserver.** Lukas entscheidet,
   *was* er tun will; ob es läuft, entscheidet `lib/policy.ts` — nach dem
   Modell, vor dem Werkzeug mit den echten Zugangsdaten.
2. **Vier Stufen.** R0 lesen und R1 intern laufen allein; R2 (Wirkung nach
   außen) und R3 (Geld, Zerstörung) brauchen die Freigabe des Betreibers. Ein Werkzeug ohne
   Einstufung ist automatisch R2 — *fail closed*. Eine Freigabe gilt für genau
   die Argumente, die sie zeigt (Argument-Hash).
3. **Fremder Inhalt macht vorsichtig.** Hat Lukas im selben Gespräch kürzlich
   Web, Mail, MCP oder Subagenten gelesen, brauchen Shell, Anrufe,
   Code-Vorschläge und neue Subagenten eine Freigabe, auch wenn sie sonst
   allein liefen.
4. **Fremde bekommen keine Werkzeuge.** Nicht "die Anweisung, keine zu
   benutzen", sondern ein leeres Array im Modellaufruf. Der Website-Chat hat
   genau ein Werkzeug ohne Wirkung: die Kontaktkarte.
5. **Anhalten geht immer.** Der Not-Stopp greift vor der Policy, überlebt
   Neustarts und hält auch ereignisgesteuerte Läufe und geplante Rückrufe an.

Das vollständige Bild — Vertrauensgrenzen, Angriffe, was absichtlich offen
bleibt und was an Restrisiko übrig ist — steht in
**[docs/SICHERHEITSMODELL.md](docs/SICHERHEITSMODELL.md)**. Eine Schwachstelle
melden: **[SECURITY.md](SECURITY.md)**.

Der Aufbau mit Diagrammen: **[docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md)**. Alle Dokumente: **[docs/README.md](docs/README.md)**.

---

## Aufbau

Monorepo mit npm-Workspaces:

```
artifacts/api-server        Express 5, als ein ESM-Bündel gebaut (esbuild)
artifacts/api-server/bench  Benchmarks und Evals (SWE, Werkzeugwahl, Gedächtnis, Vertrieb)
artifacts/lukas-ui          Dashboard — React 19, Vite, Tailwind v4, wouter, framer-motion
artifacts/landing-page      die öffentliche Seite
services/browser            eigener Browser-Dienst (Playwright) auf Railway
services/enterprise         Mehrbenutzer-Ausbau zur Erprobung (siehe unten)
lib/lukas-core              gemeinsamer Kern: Modell-Client, Kontextfenster, Verdichtung
lib/db                      Drizzle-Schema, versionierte Migrationen, Postgres-Pool
lib/api-spec, lib/api-zod   OpenAPI-Spezifikation und die Formen, die beide Seiten teilen
scripts/                    Einrichtungshilfen (Telefonie, Code-Sandbox, Fallstudie)
docs/                       Architektur, Sicherheitsmodell, Benchmarks, Entscheidungen
```

**Enterprise (Evaluation, kein fertiges Produkt).** `services/enterprise` liegt
in `main`, baut auf dem gemeinsamen Kern auf und läuft als eigener Railway-Dienst
mit eigener, leerer Datenbank. Die CI prüft die Regression bei jeder Änderung.
Stand heute:

| | Stand in `main` |
|---|---|
| Mandanten | eine Organisation pro Installation (eine Instanz pro Kunde) |
| Konten | Standardmäßig ohne feste Kontogrenze. Betreiber können `ENTERPRISE_ACCOUNT_LIMIT` für [Anlage und Reaktivierung](services/enterprise/README.md#kontolimit) setzen. Die Tagesbudgets bleiben bestehen. |
| Anmeldung | persönliche Zugangsschlüssel (Testschlüssel für 48 Stunden oder 14 Tage) oder Microsoft Entra ID (OIDC mit PKCE); kein SAML, kein Gruppenabgleich |
| Rollen | Geschäftsführung: alles · Admin: legt Mitarbeiterkonten an und bearbeitet sie, nur mit Agenten, die er selbst hat · Mitarbeiter: die freigegebenen Agenten |
| Anschlüsse | Datenquellen nur lesend (IMAP, ClickUp, Fathom, Markdown/Obsidian); in Enterprise ClickUp-Aufgaben anlegen nach Freigabe durch die Person; Slack und Teams als Chat-Kanäle |
| Grenzen | 40 Aufträge pro Tag und Installation, 10 pro Person, 3 gleichzeitig |
| Backups | Das [Sicherungswerkzeug](docs/engineering/INDEPENDENT-REVIEW.md#recovery) kann verschlüsselte PostgreSQL-Sicherungen erstellen, prüfen und testweise wiederherstellen. Der Betreiber verantwortet Speicherort, Schlüssel und Zeitplan. |

Einsatz als geführte Demo: eine Instanz pro Interessent, nur Testdokumente,
zeitlich begrenzte Schlüssel für Geschäftsführung und Mitarbeiter. Details:
[services/enterprise/README.md](services/enterprise/README.md).

---

## Betrieb

**Eine Zeile, beliebiger Linux-Server** (installiert Docker bei Bedarf, erzeugt
alle Geheimnisse, startet Lukas mit eigener Postgres):

```bash
curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | bash
# mit eigener Domain + automatischem HTTPS:
curl -fsSL https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/install.sh | LUKAS_DOMAIN=lukas.example.com bash
```

Der Installer verwendet auf deutschen Systemen Deutsch, sonst Englisch.
Mit `LUKAS_INSTALL_LANG=de` oder `en` vor `bash` lässt sich die Sprache vorgeben.
Unter Windows die [Linux-Shell von WSL 2 mit Docker-Integration](https://docs.docker.com/desktop/features/wsl/)
verwenden. Auf dem Mac zuerst Docker Desktop starten.

Am Ende steht die Dashboard-Adresse da, bei der Erstinstallation auch der
Login-Token. Der Einrichtungs-Assistent fragt dann nach dem KI-Anbieter —
Schlüssel werden verschlüsselt gespeichert, Modelle im Dashboard gewählt.

Updates sind fest und umkehrbar: Erneut ausführen löst den Branch auf einen
Commit auf, lädt genau dieses Image (`:sha-<commit>`) und hält seine Prüfsumme
fest; ist `cosign` installiert, wird auch die Signatur geprüft. Vor dem Update
werden Datenbank und Datenordner nach `./sicherungen` gesichert (die letzten 5
bleiben). `LUKAS_ZURUECK=1 bash install.sh` geht auf die vorherige Version samt
Datenbankstand zurück. Eigene Einstellungen gehören in `lukas.env`, die kein
Update anfasst.

**Docker Compose** (dasselbe von Hand): `docker compose up -d` im Checkout.
Nötig ist nur `DATABASE_URL` (setzt Compose). Fehlen `LUKAS_API_TOKEN` oder
`LUKAS_TRESOR_SCHLUESSEL` und zeigt `LUKAS_DATEN_DIR` auf ein dauerhaftes Volume
(im Image `/daten`), erzeugt Lukas sie beim ersten Start in
`/daten/geheimnisse.json` — Token lesen mit
`docker compose exec lukas cat /daten/geheimnisse.json`. Ohne dauerhaften Ordner
wird nichts erzeugt: ein Tresorschlüssel in einem Wegwerf-Container nähme beim
nächsten Deploy jeden gespeicherten KI-Schlüssel mit.

Compose bindet das benannte Volume `lukas-daten` unter `/daten` ein. Bei
`docker run` das vorhandene Datenvolume mit `-v lukas-daten:/daten` einbinden
(den tatsächlichen Namen einsetzen). Bei Updates dasselbe Volume weiterverwenden.
Das Image wählt `/daten` nur bei einem vorhandenen Mount automatisch aus. Ohne
persistenten Speicher beide Geheimnisse über die Plattform setzen.

**Aus dem Quellcode:**

```bash
npm ci
cp .env.example .env      # ausfüllen — jede Variable ist dort erklärt
npm run db:deploy
npm run dev:api           # Server
npm run dev:ui            # Dashboard, in einem zweiten Terminal
```

**Ohne Datenbankserver (PGlite):** Wer Lukas auf einem Rechner ausprobieren will,
braucht kein Postgres einzurichten. `npm run build && npm run start:lokal` startet
PGlite — echtes Postgres als WebAssembly im Node-Prozess — mit den Daten in
`.lukas-daten/postgres` (oder `LUKAS_DATENORDNER`), spielt dieselben Migrationen ein
und startet den Server dagegen. Der Code bleibt derselbe: PGlite wird über das
Postgres-Protokoll angesprochen, und die CI lässt den vollständigen Integrationslauf
dagegen laufen. Grenzen, bewusst: ein Prozess (eine Sperrdatei verweigert einen
zweiten auf demselben Ordner), und alle Verbindungen teilen sich eine Sitzung,
Sperren gelten also nur in diesem Prozess. Für mehrere Instanzen oder viele
gleichzeitige Nutzer `DATABASE_URL` auf ein echtes Postgres setzen (das macht der
Installer oben).

Ohne DATABASE_URL hört die API auf 127.0.0.1, standardmäßig auf Port 5000 (änderbar über PORT).
Die Zugangsdaten liegen beim ersten Start in `.lukas-daten/postgres.zugang/geheimnisse.json`
oder `<LUKAS_DATENORDNER>.zugang/geheimnisse.json`. Mit `LUKAS_DATEN_DIR` lässt sich der
Zugangsordner festlegen. Nur auf einem privaten Einzelplatzrechner verwenden. Eigene
Datenordner außerhalb des Projekts ablegen und zusammen mit dem Zugangsordner bei
gestopptem Lukas sichern. Nach dem Build prüft `node scripts/check-start-lokal.mjs`
Start, Sperre, API-Zugriff und Neustart mit temporären Daten. Port 5000 muss frei sein.

**Prüfungen** (dieselben wie in CI):

```bash
npm run typecheck         # tsc über alle Pakete, die check-*.mjs, Bench-Prüfungen und die Frontend-Tests
npm run test -w @workspace/lukas-ui   # nur die Dashboard-Tests
npm run bench:vertrieb -w @workspace/api-server        # Vertriebs-Eval offline (Playbook deckt alle Szenarien)
npm run bench:vertrieb:live -w @workspace/api-server   # echte Verkaufsgespräche + Richter, braucht einen Modellschlüssel
npm run bench:swe:smoke -w @workspace/api-server       # SWE-Coding-Agent Ende zu Ende, geskriptetes Modell + echter Container
npm run bench:swe:eigene -w @workspace/api-server      # Python-Funktionstest mit 7 Aufgaben, Modellaufrufe können Geld kosten
```

**Deployment:** Railway baut aus `main` (Konfiguration in `railway.json`).
`start:deploy` führt vor dem Start `db:deploy` aus (versionierte Migrationen
aus `lib/db/migrations`). Schlägt es fehl, startet der Server **nicht** — ein
Server auf einem Schema, das er nicht kennt, scheitert sonst später und an
unklarer Stelle.

**Mindestens nötig:** `DATABASE_URL`, `PORT`, dazu `LUKAS_API_TOKEN` und
`LUKAS_TRESOR_SCHLUESSEL` (selbst setzen oder über `LUKAS_DATEN_DIR` erzeugen
lassen). KI-Anbieter werden im Dashboard verbunden; ein Anbieter-Key in der
Umgebung (z. B. `OPENAI_API_KEY`) ist optional. Ohne den Token bleibt die private API **geschlossen**
(503), außer bei ausdrücklichem `NODE_ENV=development`.

**Schalter für den Hintergrundbetrieb:**

| Variable | Wirkung |
|---|---|
| `LUKAS_OWNER_NAME` | Ersatzname des Betreibers, solange im Einrichtungsassistenten kein Profil angelegt ist (ohne beides: neutral „Betreiber“) |
| `LUKAS_WEBSITES`, `LUKAS_WEBSITES_EXTERN` | Websites für Besuchsmessung bzw. fremde Auswertungen (siehe `.env.example`) |
| `LUKAS_WIDGET_HOSTS`, `LUKAS_VERTRIEBS_CHAT_ORIGINS` | Wo Widget und öffentlicher Vertriebs-Chat laufen dürfen |
| `LUKAS_ANFRAGEN_EMAIL` | Fester Empfänger für Telefonanfragen (sonst Kontaktadresse im Profil) |
| `LUKAS_PROJEKTE` | Projekte, die Lukas sicher wiedererkennt (JSON) |
| `LUKAS_EINRICHTUNG_IMPORT` | Optional: Profil und Firmenwissen beim ersten Start einspielen |
| `LUKAS_AUTONOMY_ENABLED` | autonome Läufe überhaupt erlauben |
| `LUKAS_AUTONOMY_INTERVAL_MIN` | Takt der Anlassprüfung (Standard 270) |
| `LUKAS_BACKGROUND_PAUSED` | pausiert alle selbst gestartete Arbeit; Chat und Telefon bleiben |
| `LUKAS_SUPERVISION` | unabhängige Prüfung autonomer Ergebnisse durch ein anderes Modell |
| `LUKAS_REVIEW_MODELS` | erlaubte Prüfmodelle, Komma-Liste `anbieter:modell` |
| `LUKAS_GOAL_EVENTS_ONLY` | erlaubt trotz Pause genau den ereignisgesteuerten Ziel-Lauf (nur mit Supervision). Scheitert die Startprüfung der Prüfmodelle, bleibt nur die selbst gestartete Arbeit aus; Chat und Telefon laufen weiter |
| `LUKAS_TAGESBUDGET_WARNUNG` / `LUKAS_TAGESBUDGET_STOPP` | UTC-Tagesgrenzen in Tokens für automatische Starts. 0 deaktiviert den Stopp. Ausdrückliche Betreiberanfragen bleiben möglich. |
| `LUKAS_LOCAL_BILLABLE` | `true` zählt auch die lokale Route, etwa bei einem kostenpflichtigen Proxy. |
| `LUKAS_STABILE_WERKZEUGE_MAX` | Obergrenze des cache-stabilen Werkzeugsatzes pro Unterhaltung (Standard 24) |
| `LUKAS_ALARM_EMAIL` | feste Adresse für Alarm-Mails bei dringenden Meldungen; leer = keine |
| `LUKAS_TAGESBERICHT_EMAIL`, `LUKAS_TAGESBERICHT_STUNDE`, `LUKAS_TAGESBERICHT` | Tagesbericht zusätzlich per Mail an diese feste Adresse; Stunde in deutscher Zeit (Standard 7); `aus` schaltet ihn ab |
| `LUKAS_DATENORDNER` | Datenordner für `npm run start:lokal` (PGlite, ohne `DATABASE_URL`); Standard `.lukas-daten/postgres` |
| `LUKAS_LESE_CACHE_TTL_MS` | Lebensdauer des Lese-Caches (Standard 300000, 0 = aus) |
| `LUKAS_BROWSER_BILDER` / `LUKAS_BROWSER_BILDER_SPERRE` | `aus` schickt keine Browser-Bildschirmfotos ans Modell; eine Komma-Liste von Domains sperrt sie nur dort |

Der **Not-Stopp** ist bewusst keine Variable: `GET/POST /api/lukas/notstopp`
oder der Schalter auf der Startseite. Er wirkt sofort und gilt über Deploys
hinweg, bis er aufgehoben wird.

---

## Wie hier geprüft wird

Der [Leitfaden für die lokale Prüfung](docs/engineering/OFFLINE-REVIEW.de.md)
trennt Tests mit Attrappen, Prüfungen in einer eingebetteten Datenbank und
Nachweise, für die eine unabhängige Umgebung nötig ist. Die Dashboard- und
API-Werte wurden am 18. Dezember 2026 in dieser Arbeitskopie geprüft.
Die Server-Abdeckung und die Gedächtniswerte sind ältere interne Messungen.
Ein simuliertes Jahr liefert keinen Nachweis für ein Jahr Dauerbetrieb.

| Was | Ergebnis | Wie |
|---|---|---|
| Testabdeckung Server | 71,4 % Zeilen, 79,0 % Funktionen; 42 von 203 Dateien noch ohne Prüfung | `npm run abdeckung -w @workspace/api-server`: die ganze Prüfkette unter V8-Abdeckung, über Sourcemaps auf `src/` zurückgerechnet; unberührte Dateien zählen mit 0 % |
| Testabdeckung Dashboard | 59,22 % Zeilen (3.027 von 5.111), 259 Tests in 39 Dateien | `npm run test:abdeckung -w @workspace/lukas-ui` |
| Gedächtnisabruf | Trefferquote@5 100 %, MRR 0,96, 0 veraltete Fakten, enthält sich bei 4 von 4 Fragen ohne Wissen | `bench/gedaechtnis-eval-sql.mjs` gegen echtes Postgres, ohne Embeddings (Untergrenze); vor der Grundform-Verbesserung: 72 %, MRR 0,64, 1 von 4 |
| Langzeitgedächtnis (simuliertes Jahr) | 2.958 Notizen über 365 Tage: 11 von 12 Fakten von vor 10–12 Monaten unter den ersten 5, 6 von 6 versionierte Änderungen ohne eine veraltete Version, neuere Version oben bei 5 von 6 unmarkierten Änderungen, 10 von 12 Notizen bei Fragen, die drei davon brauchen, Suche p95 unter 50 ms. Was fehlt, sind Synonyme („allergisch“ gegen „keine Nüsse“), dafür braucht es Embeddings | `bench/gedaechtnis-langzeit-sql.mjs` gegen echtes Postgres, deterministisch, ohne Embeddings (Untergrenze); vor der Gewichtung seltener Wörter: 10 von 12 und 8 von 12 |
| API-Doku | 141 Operationen, keine erkannte Route ohne Eintrag | `cd artifacts/api-server && node scripts/check-openapi.mjs` |

Der Gedächtnis-Satz ist klein (23 Erinnerungen, 18 Fragen plus 10 nach dem
Abstimmen geschriebene, zurückgehaltene). Die zurückgehaltenen Fragen schaffte
auch der alte Abruf; sie zeigen also, dass nichts auswendig gelernt wurde, nicht
dass die Verbesserung weiter verallgemeinert.

### Claw-SWE-Bench

[Claw-SWE-Bench](https://github.com/TokenRhythm/claw-swe-bench) verwendet das
offizielle SWE-bench-Testsystem. Hier stehen **zwei Zwischenstände desselben
eigenen Laufs** mit DeepSeek V4.1 Flash über OpenRouter am 16. Dezember 2026.
**Nur Summen sind erhalten.** Mit dem Mietserver gingen die Patches,
Transkripte und einzelnen `report.json` verloren. Einzelergebnisse lassen
sich deshalb nicht nachprüfen.

| Lukas v3, adaptive Denktiefe | Gelöst | Quote | Kosten nach Formel |
|---|---:|---:|---:|
| Erster Versuch einschließlich Abbrüchen | 278/350 | 79,4 % | Unbekannt |
| Derselbe Lauf nach 16 Wiederholungen, nur Summen | 289/350 | 82,6 % | 21,77 $ |

Als das OpenRouter-Guthaben aufgebraucht war, brachen 18 Aufgaben ab (HTTP 402).
Zwei waren bereits gelöst. Von den übrigen 16 brachte die Wiederholung elf
weitere Lösungen. Ein leerer Patch nach Zeitüberschreitung zählt als ungelöst.
349 Aufgaben erhielten ein Urteil. Die Summe umfasst 43/50 Python-Aufgaben
und 246/300 mehrsprachige Aufgaben. Bei Wiederholungen ging nur der zweite
Versuch in die Kosten ein. Auf die gewerteten Versuche entfielen laut Bericht
**14,38 $** bei OpenRouter. Der gesamte Tagesverbrauch des Schlüssels betrug
**17,48 $**, einschließlich verworfener Versuche, eines weiteren Laufs und Kurztests.

Die [Rangliste](https://claw-swe-bench.github.io/) mittelt drei vollständige
Läufe mit demselben Modell und fester Denktiefe `xhigh`. Lukas erhöhte die
Denktiefe erst nach Fehlschlägen. Der erste Versuch lag unter Hermes und
OpenClaw. Die unterschiedlichen Verfahren belegen weder einen Qualitäts-
noch einen Kostenvorteil.

| Veröffentlichte Referenz, festes `xhigh` | Mittel aus 3 Läufen | Formel je 350 | Je Lösung |
|---|---:|---:|---:|
| Hermes Agent | 81,7 % | 36 $ | 0,126 $ |
| OpenClaw | 79,8 % | 50 $ | 0,179 $ |
| nanobot | 79,6 % | 78 $ | 0,280 $ |
| DeepSeek Harness | 76,5 % | 41 $ | 0,153 $ |
| ZeroClaw | 76,1 % | 99 $ | 0,372 $ |
| Meta-Harness | 74,9 % | 13 $ | 0,050 $ |
| GenericAgent | 71,5 % | 12 $ | 0,048 $ |

[Laufbericht und Wiederholungen](artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md) · [Preisformel und Tokensummen](docs/benchmark-kosten.md)

**Funktionstest für Code.** Lukas bestand [7/7 kleine Python-Aufgaben](artifacts/api-server/bench/swe/eigene/ergebnis.md).
[Tests](artifacts/api-server/bench/swe/eigene/aufgaben.mjs) und [Musterlösungen](artifacts/api-server/bench/swe/eigene/loesungen.mjs)
liegen im Repository. Damit lässt sich der Ablauf prüfen. Für einen Vergleich
eignet sich der offizielle [`verified_mini_50`-Satz](artifacts/api-server/bench/swe/claw/README.md)
mit gleichen Einstellungen für alle Agenten. Diese Teilmenge enthält nur Python.

Der Maßstab: **jede wichtige Zusage braucht eine Gegenprobe.** Die Abwehr wird
entfernt, und der Test muss anschlagen. Tut er das nicht, war er keiner.
Beispiele, bei denen genau das passiert ist:

- Der DNS-Rebinding-Test lief zuerst grün und bewies nichts — der erfundene
  Name scheiterte ohnehin. Jetzt läuft ein echter Server auf 127.0.0.1, und die
  Attrappe behauptet, `localhost` sei öffentlich.
- Die Gegenprobe zum Entsperren biss nicht, weil die Attrappe die Sperre schon
  beim Verbindungsende freigab — wie Postgres auch. Jetzt wird das
  ausdrückliche `pg_advisory_unlock` verlangt: hinter einem Verbindungs-Pooler
  wird die Sitzung weitergereicht, nicht beendet.

---

## Aktuelle Grenzen

Ehrlich, weil ein System, das besser klingt als es ist, gefährlicher ist als
eines mit bekannten Lücken.

**Stand der Punkte aus externen Bewertungen**

| Punkt | Stand |
|---|---|
| Wiederaufnahme unterbrochener Aufgaben | **Automatisch, mit Prüfung zuerst**: nach einem Neustart wird der abgerissene Lauf erkannt (auch ein junger, sobald er sich von einem noch zu Ende laufenden Lauf des alten Prozesses unterscheiden lässt, spätestens nach etwa 30 Min.), abgeschlossen, und ein neuer Lauf setzt mit den Checkpoints jedes Werkzeugschritts fort. Vor jeder Wiederholung prüft er den tatsächlichen Stand; abgerissene Aktionen mit Außenwirkung bleiben *unklar*, bis der Betreiber sie klärt |
| Vollständig autonome Codeverbesserung | Eingeschränkt, **mit Absicht**: Lukas schlägt Änderungen vor, der Betreiber übernimmt sie |
| Bewertung des Nutzens eigener Ziele | **Ergänzt**: Zielbilanz — gemessener Aufwand je Ziel neben dem angegebenen Nutzen, sichtbar im Autonomie-Briefing |
| Bildschirmfotos an den Modellanbieter | **Abschaltbar**: `LUKAS_BROWSER_BILDER=aus` oder Sperrliste für Domains |
| Auf das Unternehmen des Entwicklers zugeschnitten | **Behoben**: keine Betreiberdaten im Repository; Einrichtungsassistent, Profil und Firmenwissen je Installation |
| Sprache | Deutsch und Englisch in der Oberfläche. Das [Glossar](docs/GLOSSARY.md) erklärt deutsche Bezeichner. Gespeicherte Schlüssel und API-Pfade bleiben kompatibel. |
| Sicherheits-Restrisiken | Nicht öffentlich; Meldeweg in [SECURITY.md](SECURITY.md) |
| Restore in Produktion getestet | **Offen** (siehe unten); Export, Zurücksetzen des Persönlichen und Wiedereinlesen sind in CI gegen echtes Postgres geprüft |
| SSH/Docker-Integration | **Offen**, in Tests nachgebaut (siehe unten) |
| Marktvalidierung | **Offen**: bisher ein Betreiber im Echtbetrieb |

**Sicherheit**

- **Hinterlegte Zugangsdaten kann niemand auslesen — auch Lukas nicht.** Die
  Werte liegen AES-256-GCM-verschlüsselt in der Datenbank, der Schlüssel steht
  in der Umgebung (`LUKAS_TRESOR_SCHLUESSEL`); ohne ihn wird nichts gespeichert
  statt im Klartext. Über die Schnittstelle lassen sie sich anlegen und löschen,
  nicht lesen. Im Plan steht `{{PASSWORT}}`, eingesetzt wird erst im
  Browser-Container.
- **Die Fremdinhalt-Markierung lebt im Speicher.** Sie gilt pro Gespräch für
  eine begrenzte Zeit und geht bei einem Neustart verloren.
- **Es gibt weitere bekannte Restrisiken rund um Telefonie und
  Authentifizierung.** Sie werden verfolgt, aber nicht hier aufgeschlüsselt:
  eine Anleitung für Angriffe gehört nicht in ein öffentliches README. Eine
  gefunden? Siehe [SECURITY.md](SECURITY.md).

**Betrieb**

- **Mehrere Instanzen, ein Worker.** Not-Stopp und Gesprächsstopp erreichen
  jede Instanz sofort über Postgres `LISTEN/NOTIFY` (`lib/instanz-bus.ts`; der
  15-Sekunden-Abgleich bleibt als Rückfall). Instanzen mit `LUKAS_ROLLE=web`
  bedienen Anfragen ohne Hintergrundarbeit, `LUKAS_ROLLE=worker` übernimmt
  Autonomie, Konsolidierung und Rückrufe; Läufe sind zusätzlich über
  Advisory-Locks gesichert. Weiter pro Instanz: offene SSE-Leitungen und
  geparkte Anrufanlässe, ein Chat-Stream muss also auf seiner Instanz bleiben
  (Sticky Sessions).
- **Die Wiederaufnahme setzt die Arbeit fort, nicht den genauen Schritt.** Ein
  abgebrochener autonomer Lauf wird erkannt und geschlossen
  (`lib/lauf-wiederaufnahme.ts`), und ein neuer Lauf startet automatisch mit
  seinen Checkpoints, spätestens etwa 30 Minuten nach dem Neustart. Er spielt
  den alten Lauf nicht Schritt für Schritt nach: ein Agentenzug ist ein
  Gespräch mit einem Modell, kein nummeriertes Skript, und Wirkungen müssen erst
  geprüft werden. Eine abgerissene Mail, SMS oder ein Befehl wird erst nach
  Klärung durch den Betreiber wiederholt.
- **Shell und Sandbox hängen am Droplet.** Beide laufen per SSH; passt der
  Schlüssel nicht, fallen sie aus, während Browser, Suche und Chat weiterlaufen.
- **Lernen ist eng.** Gelernt wird aus dem Ausgang von Werkzeugaufrufen, aus
  Bewertungen im Chat und — mit Supervision — aus geprüften Checklisten. Der
  Aufwand eines Ziels ist gemessen, der Nutzen Lukas' eigene Angabe, solange der
  Betreiber keine Abnahme bucht. Es ist kein Training: das Modell ändert sich
  nicht, nur was in seinem Kontext steht.
- **Gefühle sind abgeleitet, nicht empfunden.** Sie unterscheiden sich, weil
  sie aus verschiedenen Lagen stammen, und sie ändern das Verhalten. Ob dabei
  etwas erlebt wird, sagt dieser Code nicht — und behauptet es auch nicht.
- **Metriken sind ein Vergleich, kein Alarmsystem.** Es gibt Zeitreihen über
  vierzehn Tage (`lib/kennzahlen.ts`): Werkzeug-Fehlerquote, Tokens,
  Cache-Quote, Störungen, Freigaben. Auffällig heißt: heute gegen den
  **Median** der Vortage. Lukas bekommt den Befund im nächsten autonomen Lauf,
  der Betreiber eine Meldung — aber keine Benachrichtigung außerhalb des Dashboards und
  keine Traces.
- **Doppelte Zustellung ist bei SMS, E-Mail und Rückrufen ausgeschlossen,
  bei den übrigen Werkzeugen mit Außenwirkung nur der blinde Wiederholversuch.**
  SMS (Nachrichtentabelle), E-Mail (`lib/versandsperre.ts`) und geplante
  Rückrufe reservieren *vor* der Wirkung. Anrufe, Browser-Bedienung,
  Host-Befehle und fremde MCP-Werkzeuge laufen über das Aktionsbuch: ein
  unterbrochener Versuch gilt als *unklar* und wird nicht wiederholt, bis der
  Betreiber ihn klärt. Eine erfolgreiche Aktion darf dagegen erneut laufen — dieselbe
  Eingabe zweimal ist dort oft gewollt.
- **Restore ist übbar, in Produktion noch nicht geübt.**
  `npm run backup:probe -w @workspace/db` sichert, spielt in eine
  Wegwerf-Datenbank zurück, vergleicht die Zeilen aller `lukas_*`-Tabellen und
  misst die Dauer. Lokal gelaufen, gegen die Railway-Datenbank noch nicht.

**Prüfungen**

- **SSH und Docker sind weiterhin nur nachgebaut.** `npm run bench:integration`
  prüft gegen echtes Postgres, echte Weiterleitungsketten, zwei echte Prozesse,
  einen echten Browser und den ganzen Token-Weg gegen einen echten HTTP-Server.
  Was fehlt: dass ein `docker exec` auf dem Droplet wirklich so antwortet, wie
  die Attrappe behauptet.
- **API-Verträge.** Der [statische Abgleich](artifacts/api-server/scripts/check-openapi.mjs)
  vergleicht Methoden und Pfade mit [OpenAPI](lib/api-spec/openapi.yaml).
  Er prüft die erkannten Routen. Berechtigungen, Nutzdaten und die Antwort
  eines laufenden Dienstes brauchen eigene Tests.
- **Dashboard.** Die Tests prüfen unter anderem Freigaben, Not-Stopp,
  Antwortentwürfe und Verbrauchsdaten. Die Zeilenabdeckung ist lückenhaft.
- **Externe Prüfung.** Unabhängige Sicherheits- und Langzeitberichte stehen aus.
  Die [Prüfanleitung](docs/engineering/INDEPENDENT-REVIEW.md) deckt Datentrennung,
  Neustarts, die Kontrolle der Messdaten und die Wiederherstellung ab.
- **Erledigt wird erst seit Kurzem gezählt.** Daumen hoch/runter im Chat
  bucht jetzt eine Abnahme des zugehörigen Auftrags; damit lassen sich Tokens
  pro *erfolgreich erledigter* Aufgabe messen. Autonome Läufe und Telefon
  werden noch nicht abgenommen. Den Python-Funktionstest und den
  [Claw-SWE-Bench-Adapter](artifacts/api-server/bench/swe/claw/README.md)
  beschreibt [Wie hier geprüft wird](#wie-hier-geprüft-wird).

**Fachlich**

- **`browser_do` rät nicht.** Er braucht eine CSS-Auswahl oder sichtbaren Text;
  eine Seite, die beides verschleiert, bedient er nicht zuverlässig.
- **Bildschirmfotos gehen an den Modellanbieter — außer man schaltet sie ab.**
  Passwortfelder werden vor der Aufnahme geleert und danach zurückgeschrieben,
  das Passwort ist also nicht im Bild; alles andere auf der Seite schon.
  `LUKAS_BROWSER_BILDER=aus` schickt gar keine Bildschirmfotos,
  `LUKAS_BROWSER_BILDER_SPERRE=bank.example,…` keine für diese Domains (Lukas
  arbeitet dann nur mit dem Seitentext).
- **Eingehende SMS lösen bewusst nichts aus.** Sie werden abgelegt und dem
  Betreiber gemeldet, mehr nicht. Eine SMS ist nicht authentifiziert; die
  Absendernummer behauptet allein das Netz. Wer hier etwas auslösen könnte,
  hätte eine Fernbedienung.
