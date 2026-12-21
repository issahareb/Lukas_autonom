# Architektur-Entscheidungen

> Beispielname: „Anna“ steht in diesem Dokument für die Person, die Lukas betreibt.

Bezug: `LUKAS_Final_Technical_Architecture_20260809.md` (Zielarchitektur-Entwurf).
Dieses Dokument hält fest, was davon umgesetzt wurde, was bewusst anders
entschieden wurde und warum.

---

## Ausgangslage: Web-App und Trading-System sind getrennt

Dieses Repo enthält nur die TypeScript-Seite (`artifacts/`, `lib/`, `services/`),
die auf Railway läuft. Das frühere Python-System (Trading-Bots, Reasoner,
Watcher als systemd-Dienste auf einem Droplet) lag bis Dezember 2026 unter
`vps/` und ist seitdem nicht mehr Teil des Repos. Es steht weiter in der
Git-Historie.

Die Verbindung war und ist bewusst schmal: Die Web-App **liest** höchstens die
Postgres des VPS über `VPS_DATABASE_URL` (Trades, Bankroll,
`get_trading_stats`). Sie startet oder steuert keine Bots. Ein Fehler im
Dashboard kann den Trading-Betrieb nicht stören.

---|---|---|
| Sprache | TypeScript | Python |
| Läuft auf | Railway | DigitalOcean-Droplet |
| Inhalt | Dashboard, API, Sprachchat, Portfolio-Widget, WhatsApp | Trading-Bots, Reasoner, Watcher |
| Prozessmodell | ein Web-Service | 10 systemd-Dienste |

Die Verbindung ist bewusst schmal: Die Web-App **liest** die Postgres des VPS über
`VPS_DATABASE_URL` (Trades, Bankroll, `get_trading_stats`). Sie startet oder
steuert die Bots nicht.

Der Architektur-Entwurf behandelt beide als ein System. Das stimmt so nicht — und
die Trennung ist keine Altlast, sondern nützlich: Ein Fehler im Dashboard kann den
Trading-Betrieb nicht stören.

---

## Umgesetzt

### 1. Policy Decision Point (`lib/policy.ts`)

Der Kernsatz des Entwurfs — *„Ein LLM ist niemals ein Autorisierungsserver"* — ist
umgesetzt. Jeder Tool-Aufruf durchläuft eine deterministische Prüfung, **nachdem**
das Modell entschieden hat und **bevor** das Tool mit echten Credentials läuft.

Risikostufen:

| Stufe | Bedeutung | Tools |
|---|---|---|
| R0 | nur lesen | `query_memory`, `fetch_url`, `web_search`, `github_*`, `email_search`, `email_read`, `get_trading_stats`, `get_moltbook_activity` |
| R1 | interne Arbeit | `save_memory`, `create_goal`, `update_goal`, `write_diary`, `feel`, `set_status`, `execute_command` im isolierten Container und `reset_sandbox` |
| R2 | Außenwirkung oder ungeklärtes Risiko | `email_send`, `send_sms`, unbekannte Werkzeuge |
| R3 | besonders kritische Vorgänge | `execute_on_host` und `execute_command` ohne Container bei `LUKAS_HOST_APPROVAL=true` |

Die [Werkzeugrichtlinie](../artifacts/api-server/src/lib/policy.ts) bestimmt
die Stufe zur Laufzeit. E-Mails brauchen eine gültige Freigabe. Die
[Konfigurationsvorlage](../.env.example) und Docker Compose setzen für direkte
Hostbefehle `LUKAS_HOST_APPROVAL=true`. Fehlt die Einstellung in einer eigenen
Installation oder ist sie deaktiviert, können direkte Befehle mit R1 laufen.
Lesezugriffe auf fremde Inhalte können die Stufe auf R2 erhöhen. Prüfe deshalb
die tatsächliche Umgebung jeder Instanz. `LUKAS_DIRECT_SSH_COMMANDS=false`
sperrt direkte SSH-Befehle. Die isolierte Docker-Sandbox bleibt für die übliche
Arbeit ohne Einzelfreigabe verfügbar.

Freigaben sind an einen SHA-256-Hash der normalisierten Argumente gebunden und
gelten **einmal**. Ändert Lukas ein Argument, passt der Hash nicht mehr.

**Bestätigung im Chat ersetzt die Dashboard-Freigabe (nur R2).** Sagt Anna
„schick das ab", ist das dieselbe bewusste Entscheidung wie ein Klick — nur ohne
Umweg. Geprüft wird sein eigener, unveränderter Nachrichtentext dieses Zuges;
eine Prompt-Injection aus einer gelesenen Mail kann darin nichts unterbringen,
weil sie in Tool-Ausgaben steht und nicht in dem, was Anna getippt hat.
Ohne Nutzerzug (Cron, Hintergrund-Task) greift die Abkürzung nicht.
**R3 bleibt immer bei der Dashboard-Freigabe** — dort will man den exakten
Befehl vor Augen haben.

Die frühere Doppelprüfung beim Mailversand (Policy-Gate *und* nochmal im Tool)
ist entfallen: sie blockierte auch nach erteilter Dashboard-Freigabe noch. Zwei
Zustimmungen für eine Entscheidung, ohne Sicherheitsgewinn.

Geprüft: blockiert ohne Freigabe → läuft nach Freigabe → blockiert erneut
(verbraucht). Argument-Bindung gegen 6 Fälle inkl. Umsortierung und minimaler
Textänderung.

### 2. Ausführung isoliert (`lib/code-sandbox.ts`)

E2B abgelöst durch Docker auf Annas eigenem Droplet. Der Container bekommt:

- root, volles Internet, keinen Befehlsfilter (wie gewünscht)
- **kein** Host-Dateisystem, **keine** Host-Variablen, **keinen** Docker-Socket
- Speicher-, CPU- und PID-Limits, damit ein Amoklauf das Droplet nicht lahmlegt

Einrichtung: `scripts/setup-code-sandbox.sh` (auf dem Droplet ausführen).

### 3. Owner/Public technisch getrennt

War schon vorher so und bleibt: Das öffentliche Widget (`routes/public.ts`) bekommt
**null Tools** und ausschließlich Erinnerungen der Kategorie `public`. Die Trennung
ist Code, kein Prompt-Versprechen.

---

## Bewusst anders entschieden

### Hermes Agent: Lukas installiert ihn selbst, unter Freigabe

Hermes ist real (MIT, läuft mit OpenAI, kleiner VPS reicht) und bringt drei Dinge,
die wir nicht haben: **Skills/prozedurales Lernen, Subagents, MCP**.

Was gegen einen Blind-Umstieg spricht — und weiterhin gilt:

1. **Der Nutzen ist kleiner als der Entwurf nahelegt.** Cron haben wir (Worker),
   das Messaging-Gateway haben wir gerade selbst gebaut (WhatsApp), und das
   Gedächtnis behalten wir laut Entwurf ohnehin selbst. Bleiben drei echte Gewinne
   gegen eine große externe Abhängigkeit plus Ersatz eines funktionierenden
   Agent-Loops.
2. **Der Entwurf nennt selbst ein offenes Sicherheitsproblem** in Hermes, bei dem
   Memory-Provider-Tools die `disabled_toolsets`-Grenze umgehen. Er geht damit
   richtig um (verlässt sich nicht darauf) — aber es zeigt: junges, schnell
   bewegtes Projekt.
3. **Die Voraussetzung fehlt noch.** Hermes sinnvoll einzusetzen setzt die
   Control Plane voraus, die davor prüft. Deren Kern (Policy + Approvals) steht
   erst seit heute.

Deshalb: Hermes kommt dazu, ersetzt aber vorerst nichts. Zielbild bleibt
`hermes-owner` im Shadow Mode — nur lesende Capabilities, keine
Produktions-Writes, gegen dieselbe Policy-Schicht. Erst wenn das trägt, wandert
Verantwortung dorthin.

**Korrektur zu einer früheren Einschätzung:** Ich hatte geschrieben, Lukas
selbst installieren zu lassen würde ihm erst Root auf dem Droplet verschaffen.
Das war falsch — der Python-Lukas auf dem VPS *hatte diese Macht bereits*:
`patcher.py` schrieb Dateien und pushte mit `--force`, `lukas_brain.py` und
`loss_reasoner.py` starten Dienste neu. Die Frage war also nie, ob wir ihm das
geben, sondern ob es unbeaufsichtigt bestehen bleibt.

Entschieden wurde: **absichern statt abschalten.**

- `patcher.py` pusht nicht mehr mit `--force` auf einen festen Branch, sondern
  auf einen eigenen Branch pro Lauf (`lukas/self-patch-<zeitstempel>`) und meldet
  ihn per Telegram. Nichts wird überschrieben, jeder Diff bleibt nachvollziehbar,
  Anna merged. Die Selbstverbesserung bleibt vollständig erhalten.
  Das war dringlicher als es klingt: Am Anfang dieser Kette stehen Eingaben, die
  Fremde beeinflussen können (Reddit-Posts im Watcher, Logs im Bug-Reasoner) —
  ein manipulierter Input konnte bis in den Code durchschlagen und die Spur
  gleich mitüberschreiben.
- Hostbefehle hängen vom eingerichteten Zugang und der wirksamen Richtlinie ab.
  Behalte `LUKAS_HOST_APPROVAL=true` bei. Prüfe jeden Befehl und die Quelle
  heruntergeladener Skripte vor der Freigabe.
- Was bei R1 offen bleibt und man wissen sollte: Lukas liest fremde Mails und
  Webseiten. Eine dort untergeschobene Anweisung landet ohne Menschen dazwischen
  auf dem Host. Für Links aus Mails gibt es eine eigene Sperre
  (`isLinkFromEmail`), für Host-Befehle nicht.

### Kein 8-Phasen-Umbau am Stück

Der Entwurf beschreibt Monate an Arbeit. Die Probleme, die zuletzt tatsächlich
gestört haben (Text unlesbar auf Mobil, Lukas kennt seine eigenen Tools nicht,
Higgsfield scheitert ohne Fehlermeldung), löst keine Control Plane. Die Reihenfolge
hier ist deshalb: erst das, was wehtut, dann Struktur — und Struktur nur dort, wo
sie echtes Risiko senkt.

---

## Offen

- **Task Engine mit Wiederaufnahme** (`queued → running → waiting_approval → …`).
  Aktuell ist ein Freigabe-Vorgang an das laufende Gespräch gebunden; ein
  Neustart verliert den Faden. Für lang laufende Hintergrundarbeit nötig.
- **Audit-Log** über alle Tool-Aufrufe. Teilweise vorhanden (`lukas_debug_log`,
  Freigaben), aber nicht durchgängig korreliert.
- **SSRF-Härtung** in `fetch_url`: private/Loopback/Metadata-Ziele werden noch
  nicht geblockt. Konkretes Risiko, weil Lukas URLs aus E-Mails folgen kann.
- **VPS-Dienste hinter definierte APIs** stellen, bevor irgendetwas ihre
  Orchestrierung übernimmt.
