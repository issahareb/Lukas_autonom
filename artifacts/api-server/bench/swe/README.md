# Lukas auf SWE-Aufgaben (Claw-SWE-Bench + eigene Aufgaben)

Lukas löst echte Software-Issues: Repository verstehen, Fehler reproduzieren,
beheben, prüfen. Dafür gibt es einen eigenen Coding-Lauf, der Lukas'
Modellschicht nutzt (Routing, Prompt-Cache, Ergebnis-Verdichtung mit
`lies_ergebnis`, Schleifenerkennung, adaptive Denktiefe), aber keine Datenbank
und keinen Server braucht.

```
Host                                         Aufgaben-Container (ohne Netz)
┌──────────────────────────────┐  docker exec ┌───────────────────────────┐
│ lukas-coder.mjs              │ ───────────► │ /testbed (Repository)     │
│  Modell-Aufruf (OpenAI/…)    │              │ bash, read_file, search,  │
│  Verdichtung, finish-Tor     │ ◄─────────── │ str_replace, create_file  │
└──────────────────────────────┘   Ausgabe    └───────────────────────────┘
```

Der Container braucht kein Internet: Das Modell wird vom Host aus gerufen, die
Werkzeuge laufen per `docker exec` im Container.

## Bausteine

| Datei | Zweck |
|---|---|
| `src/bench/swe-coder.ts` | Der Coding-Agent (Werkzeuge, System-Prompt, finish-Tor, Protokoll) |
| `build-coder.mjs` | Baut `dist/lukas-coder.mjs` (ein Node-Bundle, DB/Logger gestubbt) |
| `smoke.mjs` | Ende-zu-Ende-Probe ohne echtes Modell (geskripteter Server + echter Container) |
| `claw/lukas.py` | Adapter für Claw-SWE-Bench (`--claw lukas`) |
| `claw/install.sh` | Registriert den Adapter in einem Claw-SWE-Bench-Checkout |
| `claw/upstream/` | Paket für einen PR an Claw-SWE-Bench: `setup.sh` baut Lukas dort aus dem Quellcode, `pr.sh` trägt Adapter, Registrierung und README-Zeilen ein, `PR.md` ist der Beschreibungstext |
| `claw/bilder.sh` | Lädt SWE-bench-Images (Standard: `mirror.gcr.io`) und taggt sie passend |
| `claw/lauf.sh` | Inferenz + offizielle Auswertung, auf Wunsch in Stapeln (`STAPEL=10`) |
| `claw/netz-ca.sh` | Gibt den Auswertungs-Images das Zertifikat eines TLS-Proxys (sonst scheitern Tests, die das Internet brauchen) |
| `claw/auswertung.py` | Fasst einen Lauf aus den offiziellen Berichten zusammen, mit Ranglistenvergleich |
| `claw/pipeline-probe.mjs` | Prüft die Kette mit dem Gold-Patch (muss „resolved“ ergeben) |
| `claw/mini10.txt` | 10 Instanzen aus dem offiziellen `verified_mini_50` (5 Django, 5 Sphinx) |
| `eigene/` | 7 eigene Aufgaben mit versteckten Tests und Referenzlösungen |

## Werkzeuge und Schutz

- `bash`, `read_file` (mit Zeilennummern), `search`, `list_dir`,
  `str_replace`, `create_file`, `lies_ergebnis`, `finish`
- Testdateien sind gesperrt: Lukas darf keine Tests anlegen oder ändern, die
  später bewertet werden.
- finish-Tor: kein `finish` ohne Änderung und ohne Prüflauf nach der letzten
  Änderung.
- Lange Ausgaben werden verdichtet; der Rest bleibt über `lies_ergebnis`
  abrufbar.
- Nach zwei komplett gescheiterten Runden steigt die Denktiefe auf `high`.
- Dynamisches Kontextfenster: Stufe 0 = 400.000 Zeichen, Kürzung alter
  Ausgaben ab 4.000 Zeichen (die 2 jüngsten bleiben ganz). Stufe 1 = 2×, ab
  12.000, 6 geschont; Stufe 2 = 4× (1,6 Mio. Zeichen), ab 32.000, 12 geschont.
  Angehoben wird höchstens alle 5 Runden, wenn Lukas ein gekürztes Ergebnis
  nachliest, das Fenster abschneidet, zwei Runden scheitern oder Runde 40/80
  erreicht ist. Die nächste Aufgabe beginnt wieder auf Stufe 0. `result.json`
  zeigt Stufe und Gründe. `LUKAS_SWE_KONTEXT=fest` hält Stufe 0 (Vergleich).
- Feste Denktiefe für Vergleichsläufe: `LUKAS_SWE_REASONING_EFFORT=low|medium|high|xhigh`
  (im Bench: `run_infer.py --reasoning_effort xhigh`, wie bei den Claws der
  Rangliste). `xhigh` geht nur über OpenRouter unverändert raus; der
  OpenAI-Weg nimmt dort seine höchste Stufe `high`. Ein Tippfehler bricht ab,
  statt still adaptiv zu laufen.

## Einrichten (einmalig)

```bash
# 1. Claw-SWE-Bench und zwei Python-Umgebungen
git clone https://github.com/opensquilla/claw-swe-bench /home/user/bench/claw-swe-bench
uv venv /home/user/bench/runner-env && uv pip install --python /home/user/bench/runner-env/bin/python -r /home/user/bench/claw-swe-bench/requirements.txt
uv venv /home/user/bench/swe-bench-env && uv pip install --python /home/user/bench/swe-bench-env/bin/python "swebench==4.1.0"
#    swebench 4.x: Version 5 kennt --namespace nicht mehr, das der Bench übergibt.

# 2. Adapter registrieren (baut den Coder, kopiert lukas.py, trägt "lukas" ein)
bash bench/swe/claw/install.sh /home/user/bench/claw-swe-bench

# 3. Images für die Teilmenge laden (~1,5 GB je Instanz, geteilte Schichten)
bash bench/swe/claw/bilder.sh bench/swe/claw/mini10.txt

# 4. Image für die eigenen Aufgaben
docker build -t lukas-aufgabe:py bench/swe/eigene
```

## Modell

Der Coder nutzt Lukas' Code-Route. Ohne Angabe ist das die Standard-Code-Route
aus `model-router.ts`; mit `LUKAS_MODEL_CODE` wählt man gezielt:

```bash
export LUKAS_MODEL_CODE=openai:<modell>            # braucht AI_INTEGRATIONS_OPENAI_API_KEY
export LUKAS_MODEL_CODE=anthropic:<modell>         # braucht ANTHROPIC_API_KEY
export LUKAS_MODEL_CODE=local:<modell>             # jeder OpenAI-kompatible Endpunkt
export LUKAS_LOCAL_BASE_URL=https://openrouter.ai/api/v1 LUKAS_LOCAL_API_KEY=...
```

Hinter einem HTTPS-Proxy, der den Schlüssel selbst einsetzt (Cloud-Umgebung):
`NODE_USE_ENV_PROXY=1` setzen (Nodes `fetch` liest `HTTPS_PROXY` sonst nicht)
und als Schlüssel einen Platzhalter wie `proxy-injected` eintragen.
`lauf.sh` setzt `NODE_USE_ENV_PROXY=1` von selbst, wenn `HTTPS_PROXY` gesetzt ist.

## Laufen lassen

```bash
npm run bench:swe:smoke      # Kette ohne Modell prüfen
npm run bench:swe:pruefen    # eigene Aufgaben validieren (Original scheitert, Referenz besteht)
npm run bench:swe:eigene     # Lukas löst die eigenen Aufgaben → bench/swe/eigene/ergebnis.md
bash bench/swe/claw/lauf.sh lukas-mini10-1                       # Claw-SWE-Bench, 10 Instanzen
bash bench/swe/claw/lauf.sh lukas-mini50-1 /home/user/bench/claw-swe-bench/config/verified_mini_50.txt
```

### Vergleichbar zur Rangliste

Die Rangliste rechnet alle Agenten mit `deepseek/deepseek-v4.1-flash` über
OpenRouter, 3600 s und 300 Runden je Aufgabe. Derselbe Aufbau für Lukas, in
Stapeln zu 10 (Images werden nach jedem Stapel wieder gelöscht):

```bash
LUKAS_LOCAL_BASE_URL=https://openrouter.ai/api/v1 LUKAS_LOCAL_API_KEY=<schlüssel> \
STAPEL=10 CLAW_WORKERS=2 bash bench/swe/claw/lauf.sh lukas-ds-mini50-1 \
  /home/user/bench/claw-swe-bench/config/verified_mini_50.txt \
  --model local:deepseek/deepseek-v4.1-flash --max_turns 300
```

Netz: Lukas' Arbeitscontainer läuft mit `--network none` (das Modell wird vom
Host gerufen). Das ist strenger als bei der Rangliste, deren Agenten genau
openrouter.ai erreichen durften. Die Auswertungs-Container haben Internet wie
beim offiziellen Harness; hinter einem TLS-Proxy ergänzt `netz-ca.sh` dessen
Zertifikat (Gegenprobe: die Gold-Patches der netzabhängigen Sphinx-Fälle
lösen damit 3/3, ohne Zertifikat 0/3).

`lauf.sh` setzt `SWEBENCH_NAMESPACE=swebench`: Ausgewertet wird mit den
veröffentlichten, vorgebauten SWE-bench-Images statt sie neu zu bauen. Ergebnis:
`<claw-swe-bench>/artifacts/<run_id>/` (Patches, Protokolle, `result.json` je
Instanz) und der Bericht des offiziellen Harness im Arbeitsverzeichnis.

## Kette geprüft

- `smoke.mjs`: 6 Runden, Werkzeuge im Container ohne Netz, Testsperre,
  finish-Tor, Patch korrekt, Cache-Tokens gezählt.
- `pipeline-probe.mjs` auf `django__django-11790` über `lauf.sh`: Patch
  eingesammelt, offizielle Auswertung **resolved (1/1)**. Das beweist nur die
  Verkabelung, nicht Lukas' Lösungsfähigkeit.

## Ergebnisse

| Lauf | Gelöst | Tokens (frisch / Cache / Ausgabe) | Details |
|---|---|---|---|
| Eigene Aufgaben | **7 / 7** | 32.876 / 78.663 / 7.532 | `eigene/ergebnis.md` |
| Claw-SWE-Bench `lukas-mini10-1` (Verified, 5 Django + 5 Sphinx) | **7 / 10** | 181.245 / 537.512 / 16.037 | `claw/ergebnisse/lukas-mini10-1.md` |

Beide mit Lukas' Standard-Code-Route, ausgewertet mit versteckten Tests bzw. dem
offiziellen SWE-bench-Harness. Zehn Instanzen sind eine kleine Stichprobe.

### Lite-80 auswerten

Für den kombinierten Bericht beide **originalen** Aufgabenlisten aus dem
offiziellen Checkout verwenden. Das Beispiel läuft im Verzeichnis
`artifacts/api-server/bench/swe`. Die vier Pfade über die Umgebung setzen.

```sh
python3 claw/test_auswertung.py
python3 claw/auswertung.py lukas-v2-lite80 --lite80 \
  --teil lukas-v2-lite80-multi "${MULTI_LIST:?}" \
  --teil lukas-v2-lite80-verified "${VERIFIED_LIST:?}" \
  --bench "${CLAW_BENCH:?}" --work "${SWEBENCH_WORK_DIR:?}"
```

Der Schalter prüft acht Sprachen mit je zehn eindeutigen Aufgaben, eindeutige
offizielle Urteile und vorhandene Agentenergebnisse. Die exakten IDs und
Schwierigkeitsstufen ergeben sich aus den Originaldateien. Ein fehlender
Bericht rechtfertigt keinen neuen Versuch. Zuerst klären, ob nur die
Auswertung fehlt. Änderungen, Abbrüche und Wiederholungen getrennt belegen.
Die Kostensumme umfasst nur die in den Aufgaben gemeldeten Beträge. Für
die Abrechnung mit dem Anbieter abgleichen, einschließlich Fehlversuchen.

Die normale Agentenschleife, Enterprise und der Coder verwenden dieselbe
Fortsetzungslogik. Sie gilt nur innerhalb eines laufenden Zugs bei gleichem
Modell und Endpunkt. Die Anbieterblöcke werden beim Serialisieren ausgelassen.
Explizites effort wird bei lokal konfiguriertem OpenRouter als reasoning.effort
übergeben. Für den Coder deaktiviert LUKAS_SWE_DENKWEG=0 die Fortsetzung.
Für Versionsvergleiche vor Laufbeginn Commit und Bundle-Prüfsumme sichern.
