# English module names and compatibility glossary

[English guide](engineering/OFFLINE-REVIEW.md) · [Deutscher Leitfaden](engineering/OFFLINE-REVIEW.de.md)

Use the English names in new code. A compatibility export refers to the same
binding. For example, `sendSms` and `sendeSms` use one implementation and
one action ledger. Importing the English name changes neither the approval
requirements nor the stored message.

The following table covers common entry points. Both names work at the linked
module path.

| Existing export | English export | Source |
|---|---|---|
| `sendeSms` / `letzteSms` / `nimmSmsEntgegen` | `sendSms` / `listSms` / `receiveSms` | [SMS](../artifacts/api-server/src/lib/sms.ts) |
| `mitAktionsbuch` / `klaereAktion` | `withActionLedger` / `clarifyAction` | [Personal action ledger](../artifacts/api-server/src/lib/action-ledger.ts) |
| `meldeDichBeimBetreiber` | `notifyOperator` | [Notifications](../artifacts/api-server/src/lib/notify.ts) |
| `smsNachrichten` / `telefonNummern` | `smsMessages` / `phoneNumbers` | [Database package](../lib/db/src/index.ts) |
| `useSprache` / `SprachProvider` | `useLanguage` / `LanguageProvider` | [Dashboard](../artifacts/lukas-ui/src/lib/i18n.tsx) |
| `KontextRegler` | `ContextController` | [Context levels](../lib/lukas-core/src/model/context-tier.ts) |
| `denktiefeFuerRunde` | `reasoningEffortForRound` | [Coding effort](../artifacts/api-server/src/bench/reasoning-effort.ts) |
| `Arbeitsschleife` | `AgentLoop` | [Loop](../lib/lukas-core/src/agent/agent-loop.ts) |
| `merkeVerbrauch` | `recordUsage` | [Model client](../lib/lukas-core/src/model/model-client.ts) |
| `waehleWerkzeuge` | `selectTools` | [Tool selection](../artifacts/api-server/src/lib/tool-selection.ts) |
| `verdichteWerkzeugErgebnisse` / `ersparnis` | `compactToolResults` / `charactersSaved` | [Compaction](../lib/lukas-core/src/model/compact.ts) |
| `mitErgebnisAblage` / `legeAb` / `liesAusschnitt` | `withResultStore` / `storeResult` / `readResultSlice` | [Result store](../lib/lukas-core/src/model/result-store.ts) |

Use `@workspace/db` for the English table names. It exports the original
objects after Drizzle registers the schema. There is one table per entity.
Existing database column names, request fields, tool names, saved prompts,
localized examples and receipt keys can still contain German. Keep them stable
across upgrades. For example, `lies_ergebnis` is a tool name and `cacheLesen`
and `cacheSchreiben` are receipt fields. A character count alone cannot show
token or currency savings.

## Loop and context controls

`new AgentLoop("en")` selects English loop hints and stop reasons. Omit the
argument to preserve the original German messages. Existing subclasses can
still override the older methods. Use `canContinue()`, `nextRound()` and
`recordUsage({ inputTokens, outputTokens })` when driving a loop directly.
The shared [round generator](../lib/lukas-core/src/agent/rounds.ts) already
counts rounds and tokens. Calling those methods again would double count.

`roundContextSignals({ round, tools, failedRounds, windowFull })` accepts
English field names. Call `raiseTier(signal, round)` on the task's
`ContextController` for each returned signal. Read the current `tier` and
pass `setting` to the model client. The serialized `report()` and the
identifiers in saved benchmark results retain their original format.

## Action storage

New integrations can implement the [ActionStore interface](../lib/lukas-core/src/agent/action-ledger.ts).
Use `findUnresolved` to check earlier attempts, `reserve` to claim the action
atomically, and `complete` to persist its outcome. An empty lookup alone
does not authorize an action. The reservation must return a positive safe
integer. Return `null` to block dispatch. A failure to save a provider's
acknowledgement leaves the action uncertain and requires reconciliation.

Older stores can still provide `offeneUnklare`, `reserviere` and `schliesse`.
Keep one complete set of methods together. Both contracts use the same
persisted status values. Existing approval and provider requirements apply.

## Concepts

| German | English | Where |
|---|---|---|
| Betreiber | operator — the person who runs this Lukas instance | `lib/operator.ts` |
| Urheber | author/creator of L.U.K.A.S. (fixed, see NOTICE) | `lib/lukas-core/src/author.ts` |
| Einrichtung | first-run setup (wizard) | `routes/setup-wizard.ts`, `pages/setup-wizard.tsx` |
| Profil | operator profile (name, self-employed/private, company) | `lib/profile.ts`, `lib/profile-status.ts` |
| Firmenwissen | company knowledge (approved facts, public or internal) | `lib/company-knowledge-import.ts`, `pages/company-knowledge.tsx` |
| Sicherung | backup / export / reset | `lib/backup.ts` |
| Erinnerung | memory (a stored fact) | `lib/memory-*.ts` |
| Gedächtnis / Gehirn | memory store / the memory graph ("brain") | `lib/brain.ts`, `lib/memory-graph.ts` |
| Seele | soul — the agent's core system prompt | `lib/lukas-soul.ts` |
| Werkzeug | tool | `lib/lukas-tools*.ts`, `lib/tool-*.ts` |
| Werkzeug-Auswahl | tool selection per request | `lib/tool-selection.ts` |
| Freigabe | approval (R2/R3 actions) | `lib/policy.ts`, `routes/approvals.ts` |
| Stufe R0–R3 | risk tier: read / internal / external effect / money or destruction | `lib/policy.ts` |
| Not-Stopp | emergency stop | `lib/emergency-stop*.ts` |
| Aktionsbuch | action ledger (reserve before, settle after) | `lib/action-ledger.ts` |
| Versandsperre | send lock (no duplicate email) | `lib/send-guard.ts` |
| Meldung / melden | notification to the operator / to notify | `lib/notify.ts`, `pages/notifications.tsx` |
| Wartet auf dich | waiting for you (open items) | `lib/pending.ts` |
| Arbeitsschleife | agent work loop (turn budget, rounds) | `lib/agent-loop.ts` |
| Lauf / Lauf-Wiederaufnahme | run / run checkpointing after interruption | `lib/run-recovery.ts` |
| Ziel / erledigt_wenn | goal / acceptance criterion | goals |
| Zielbilanz / Arbeitsgang / Nutzen | goal balance / work run (usage root) / stated benefit | `lib/goal-summary.ts`, table `lukas_ziel_arbeit` |
| Zeitplan | schedule (recurring jobs) | `lib/schedule*.ts` |
| Verbrauch | usage (tokens, cost) | `lib/usage-*.ts` |
| Tagesbudget | daily budget | `lib/daily-budget.ts` |
| Kennzahlen | metrics | `lib/metrics.ts`, `pages/metrics.tsx` |
| Lernen / Erfahrung | learning / recorded tool outcome | `lib/learning.ts` |
| Skill-Lernen | distilling reusable skills | `lib/skill-learning*.ts` |
| Selbstheilung | self-healing (recurring errors become proposals) | `lib/self-repair.ts` |
| Vorschlag | (code) proposal | `lib/proposals.ts` |
| Bewertung | appraisal (derives feelings from events) | `lib/assessment.ts` |
| Tagebuch | diary | `pages/diary.tsx` |
| Wallet: Anmeldung / Karte / Adresse | sign-in / payment card / address | `lib/wallet.ts` |
| Zugänge / Tresor | credentials / encrypted vault | `lib/credentials.ts`, `lib/vault.ts` |
| Netzschutz | outbound network guard (SSRF) | `lib/network-guard.ts` |
| Erfolgsbeleg | action receipts for selected completion claims | `lib/action-receipts.ts` |
| Telefon / Anruf / Rückruf | phone / call / callback | `lib/phone*.ts`, `lib/callbacks.ts` |
| Telefonanfrage | phone enquiry (lead from a call) | `lib/phone-enquiries.ts` |
| Telefon-Einrichtung | phone setup guide (tool `telefon_einrichtung`) | `lib/phone-setup.ts` |
| Vertrieb | sales (website chat and business calls) | `lib/sales.ts` |
| Websites / Website-Kennzahlen | configured websites / website analytics | `lib/websites.ts`, `lib/website-metrics.ts` |
| Haken | hook | `lib/lukas-core/src/hooks.ts` |
| Modell / Modellrouting | model / model routing | `lib/lukas-core/src/model/*` |
| Cache-Trenner | prompt cache boundary marker | `lib/lukas-core/src/model/cache-marker.ts` |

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

Run `node scripts/i18n-inventory.mjs --check` from the repository root to
check direct module exports and interface translations. This checks named
aliases in the application modules. Dedicated compatibility shims can still
expose just the old names. The check cannot identify every German word or
prove that the behavior of a renamed function stayed the same.

The [server checks](../artifacts/api-server/scripts/) cover
[task approvals](../artifacts/api-server/scripts/check-task-approval.mjs),
[the emergency stop](../artifacts/api-server/scripts/check-emergency-stop.mjs),
[author attribution](../artifacts/api-server/scripts/check-author.mjs) and
[phone workflows](../artifacts/api-server/scripts/check-phone.mjs).
Some fixtures deliberately exercise German input and output.
