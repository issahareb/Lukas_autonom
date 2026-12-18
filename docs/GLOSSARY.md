# Glossary — German names in the code, in English

[English guide](engineering/OFFLINE-REVIEW.md) · [Deutscher Leitfaden](engineering/OFFLINE-REVIEW.de.md)

Source identifiers, comments and prompts include German. New contributions can
use English. The following aliases refer to the same implementations as the
original exports. Existing import paths and serialized field names stay valid.

| Existing export | English export | Source |
|---|---|---|
| `Arbeitsschleife` | `AgentLoop` | [Loop](../lib/lukas-core/src/agent/arbeitsschleife.ts) |
| `merkeVerbrauch` | `recordUsage` | [Model client](../lib/lukas-core/src/modell/model-client.ts) |
| `waehleWerkzeuge` | `selectTools` | [Tool selection](../artifacts/api-server/src/lib/werkzeug-auswahl.ts) |
| `verdichteWerkzeugErgebnisse` / `ersparnis` | `compactToolResults` / `charactersSaved` | [Compaction](../lib/lukas-core/src/modell/verdichten.ts) |
| `mitErgebnisAblage` / `legeAb` / `liesAusschnitt` | `withResultStore` / `storeResult` / `readResultSlice` | [Result store](../lib/lukas-core/src/modell/ergebnis-ablage.ts) |

Keep `lies_ergebnis` as the tool name and `cacheLesen` and `cacheSchreiben`
as receipt fields. A character count alone cannot show token or currency savings.

## Concepts

| German | English | Where |
|---|---|---|
| Betreiber | operator — the person who runs this Lukas instance | `lib/betreiber.ts` |
| Urheber | author/creator of L.U.K.A.S. (fixed, see NOTICE) | `lib/lukas-core/src/urheber.ts` |
| Einrichtung | first-run setup (wizard) | `routes/einrichtung.ts`, `pages/einrichtung.tsx` |
| Profil | operator profile (name, self-employed/private, company) | `lib/profil.ts`, `lib/profil-stand.ts` |
| Firmenwissen | company knowledge (approved facts, public or internal) | `lib/firmenwissen-import.ts`, `pages/firmenwissen.tsx` |
| Sicherung | backup / export / reset | `lib/sicherung.ts` |
| Erinnerung | memory (a stored fact) | `lib/memory-*.ts` |
| Gedächtnis / Gehirn | memory store / the memory graph ("brain") | `lib/gehirn.ts`, `lib/memory-graph.ts` |
| Seele | soul — the agent's core system prompt | `lib/lukas-soul.ts` |
| Werkzeug | tool | `lib/lukas-tools*.ts`, `lib/werkzeug-*.ts` |
| Werkzeug-Auswahl | tool selection per request | `lib/werkzeug-auswahl.ts` |
| Freigabe | approval (R2/R3 actions) | `lib/policy.ts`, `routes/approvals.ts` |
| Stufe R0–R3 | risk tier: read / internal / external effect / money or destruction | `lib/policy.ts` |
| Not-Stopp | emergency stop | `lib/notstopp*.ts` |
| Aktionsbuch | action ledger (reserve before, settle after) | `lib/aktionsbuch.ts` |
| Versandsperre | send lock (no duplicate email) | `lib/versandsperre.ts` |
| Meldung / melden | notification to the operator / to notify | `lib/melden.ts`, `pages/meldungen.tsx` |
| Wartet auf dich | waiting for you (open items) | `lib/wartet.ts` |
| Arbeitsschleife | agent work loop (turn budget, rounds) | `lib/arbeitsschleife.ts` |
| Lauf / Lauf-Wiederaufnahme | run / run checkpointing after interruption | `lib/lauf-wiederaufnahme.ts` |
| Ziel / erledigt_wenn | goal / acceptance criterion | goals |
| Zielbilanz / Arbeitsgang / Nutzen | goal balance / work run (usage root) / stated benefit | `lib/ziel-bilanz.ts`, table `lukas_ziel_arbeit` |
| Zeitplan | schedule (recurring jobs) | `lib/zeitplan*.ts` |
| Verbrauch | usage (tokens, cost) | `lib/verbrauch-*.ts` |
| Tagesbudget | daily budget | `lib/tagesbudget.ts` |
| Kennzahlen | metrics | `lib/kennzahlen.ts`, `pages/kennzahlen.tsx` |
| Lernen / Erfahrung | learning / recorded tool outcome | `lib/lernen.ts` |
| Skill-Lernen | distilling reusable skills | `lib/skill-lernen*.ts` |
| Selbstheilung | self-healing (recurring errors become proposals) | `lib/selbstheilung.ts` |
| Vorschlag | (code) proposal | `lib/proposals.ts` |
| Bewertung | appraisal (derives feelings from events) | `lib/bewertung.ts` |
| Tagebuch | diary | `pages/diary.tsx` |
| Zugänge / Tresor | credentials / encrypted vault | `lib/zugaenge.ts`, `lib/tresor.ts` |
| Netzschutz | outbound network guard (SSRF) | `lib/netzschutz.ts` |
| Erfolgsbeleg | proof of success (no "done" without evidence) | `lib/erfolgsbeleg.ts` |
| Telefon / Anruf / Rückruf | phone / call / callback | `lib/telefon*.ts`, `lib/rueckrufe.ts` |
| Telefonanfrage | phone enquiry (lead from a call) | `lib/telefon-anfragen.ts` |
| Telefon-Einrichtung | phone setup guide (tool `telefon_einrichtung`) | `lib/telefon-einrichtung.ts` |
| Vertrieb | sales (website chat and business calls) | `lib/vertrieb.ts` |
| Websites / Website-Kennzahlen | configured websites / website analytics | `lib/websites.ts`, `lib/website-kennzahlen.ts` |
| Haken | hook | `lib/lukas-core/src/haken.ts` |
| Modell / Modellrouting | model / model routing | `lib/lukas-core/src/modell/*` |
| Cache-Trenner | prompt cache boundary marker | `modell/cache-marke.ts` |

## Words in function names

| German | English |
|---|---|
| lese… / lies… | read… |
| schreibe… / speichere… | write… / save… |
| prüfe… / pruefe | check… |
| merke… | remember… |
| wähle… / waehle | choose… / select… |
| baue… | build… |
| setze… | set… |
| lade… | load… |
| melde… | notify… |
| zähle… | count… |
| …Jetzt | current… (e.g. `profilJetzt` = current profile) |
| …Text | rendered prompt text (e.g. `lehrenText`) |
| mit… | with… / wrapped in (e.g. `mitBetreiber` = substitute operator name) |

## Checks

Every `scripts/check-*.mjs` prints what it proved on success, in German. The
name says the subject: `check-freigaben` (approvals), `check-notstopp`
(emergency stop), `check-urheber` (creator attribution), `check-telefon`
(phone number handling and call prompts), and so on.
