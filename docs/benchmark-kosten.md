# Claw-SWE-Bench: Kosten nach der Formel der Rangliste

Am 16. Dezember 2026 wurden 349 von 350 Aufgaben bewertet. Eine Zeitüberschreitung
zählt als ungelöst. Zunächst waren 278/350 (79,4 %) gelöst, nach 16 Wiederholungen
289/350 (82,6 %). Nur Summen sind erhalten. Patches, Transkripte und Einzelurteile
gingen mit dem Mietserver verloren. Siehe den
[`lukas-v3-350-1.md`](../artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md).

## Wie die Rangliste Kosten rechnet

Die veröffentlichten Kosten sind **keine Rechnungsbeträge**. Der Benchmark-Code
(`metaharness/meta_harness.py`) multipliziert die gezählten Tokens mit einem
festen Tarif, dem offiziellen DeepSeek-Hauptzeittarif für DeepSeek-V4.1-Flash:

| Tokenart | $ pro Mio. Tokens |
|---|--:|
| Eingang ohne Cache | 0,30 |
| Eingang aus dem Cache | 0,006 |
| Ausgabe (inkl. Denk-Tokens) | 1,20 |

```
kosten = (eingang_frisch × 0,30 + cache × 0,006 + ausgabe × 1,20) / 1.000.000
```

Alle Agenten erreichten das Modell über `openrouter.ai` (einziger erlaubter Host
im Benchmark). Was sie dort tatsächlich bezahlt haben, steht nicht in der
Rangliste. Lukas' tatsächliche OpenRouter-Kosten sind deshalb **nicht direkt
vergleichbar**. Vergleichbar ist dieselbe Formel auf dieselben Tokenzahlen.

In Lukas' `result.json` ist `input` bereits der frische Eingang, `cacheRead`
wird getrennt gezählt. Geprüft an einer Instanz: Summe der Prompts 2.326.870,
abzüglich Cache 2.226.176, ergibt genau den gemeldeten `input` von 100.694.

## Lukas nach dieser Formel

| Lauf | Aufgaben | gelöst | Eingang frisch | Cache | Ausgabe | Formel der Rangliste | tatsächlich (OpenRouter) |
|---|--:|--:|--:|--:|--:|--:|--:|
| v1, `verified_mini_50` | 50 | 38 | 3,48 Mio. | 102,5 Mio. | 9,84 Mio. | 13,47 $ | — |
| v2, `verified_mini_50` | 50 | 38 | 3,41 Mio. | 127,6 Mio. | 1,63 Mio. | 3,75 $ | 2,81 $ |
| v3, `verified_mini_50` | 50 | **43** | 3,56 Mio. | 88,6 Mio. | 1,48 Mio. | **3,38 $** | 2,28 $ |
| v3, Multilingual | 300 | **246** | 20,07 Mio. | 464,9 Mio. | 7,99 Mio. | 18,40 $ | 12,10 $ |
| **v3, alle 350** | **350** | **289 (82,6 %)** | 23,63 Mio. | 553,6 Mio. | 9,47 Mio. | **21,77 $** | **14,38 $** |

Alle 350 Aufgaben kosten nach der Formel der Rangliste **21,77 $**
(Nebenzeittarif: etwa 10,90 $; tatsächlich über OpenRouter: 14,38 $). Pro
Aufgabe sind das 0,062 $, davon 52 % Ausgabe, 33 % frischer Eingang und 15 %
Cache-Lesen. Der Cache-Anteil am Eingang liegt bei 95,9 %.

Zur Lösungsquote: Die Rangliste nennt mit demselben Modell Hermes 81,7 % und
OpenClaw 79,8 %, jeweils als Mittel aus 3 Läufen über alle 350 Aufgaben. Lukas'
beide Ergebnisse stammen aus demselben adaptiven Lauf. Daraus lässt sich kein Rang ableiten.

**Wiederholte Aufgaben:** Ab etwa 14:03 UTC war das OpenRouter-Konto leer
(402 „Insufficient credits“), 18 Aufgaben brachen ab. 16 davon wurden nach dem
Aufladen einmal wiederholt (12 ohne Bericht, 4 mitten im Lauf abgebrochene, die
das Framework fälschlich als abgeschlossen eingetragen hatte). 2 abgebrochene,
aber trotzdem gelöste Aufgaben behielten ihr erstes Ergebnis. Für die
wiederholten Aufgaben zählen Kosten und Ergebnis des zweiten Versuchs. Vor dem
Nachholen standen 278 von 350. Insgesamt hat der Schlüssel an diesem Tag
17,48 $ verbraucht (inklusive v2-Lauf, verworfener erster Versuche und
Kurztests).

## Einordnung gegen die Rangliste

Kosten für alle 350 Aufgaben, wie in der Rangliste veröffentlicht (dort
übernommen, nicht von uns nachgerechnet):

| Agent | Kosten 350 | pro Aufgabe |
|---|--:|--:|
| ZeroClaw | 99 $ | 0,283 $ |
| nanobot | 78 $ | 0,223 $ |
| OpenClaw | 50 $ | 0,143 $ |
| DeepSeek Harness | 41 $ | 0,117 $ |
| Hermes | 36 $ | 0,103 $ |
| **Lukas v3** | **21,77 $** | **0,062 $** |
| Meta-Harness | 13 $ | 0,037 $ |
| GenericAgent | 12 $ | 0,034 $ |

Die einheitliche Preisformel macht die aufgezeichneten Tokenmengen vergleichbar.
Die unterschiedliche Denktiefe und der Ausschluss verworfener Versuche verhindern
eine belastbare Aussage zur Ersparnis des Agenten.

## Was die Zahlen erklären — und was nicht

- **Der große Sprung war v1 → v2.** Seit v2 gibt Lukas den Denkweg des Modells
  (`reasoning_details`) an den Verlauf zurück. Das Modell muss deshalb nicht in
  jeder Runde neu von vorn denken. Die Ausgabe sank bei gleicher Lösungsquote
  von 9,84 auf 1,63 Mio. Tokens, die Kosten nach der Formel von 13,47 $ auf
  3,75 $. Von v2 auf v3 stieg die Quote von 38 auf 43 von 50, bei sogar
  etwas geringeren Kosten (drei allgemeine Arbeitsregeln für Code-Aufgaben,
  siehe `bench/swe/`).
- **Denktiefe:** Die Agenten der Rangliste liefen mit `reasoning_effort xhigh`.
  Lukas schickt standardmäßig keine feste Denktiefe (der Anbieter nutzt seine
  Voreinstellung) und hebt sie erst an, wenn eine Runde wiederholt scheitert.
  Das gehört zu Lukas' Arbeitsweise, ist aber eine **Abweichung vom Protokoll**.
  Ein Teil des Kostenvorteils kann daher von der geringeren Denktiefe kommen.
  Ein Lauf mit fester Stufe `xhigh` würde das klären.
- **Strenger beim Netz:** Lukas' Arbeitscontainer hatte gar kein Netz, die
  Agenten der Rangliste durften `openrouter.ai` erreichen.
- **Gleich:** dasselbe Modell (DeepSeek-V4.1-Flash), dieselben Instanzen,
  dasselbe offizielle SWE-bench-Harness zur Bewertung, ein Versuch pro Aufgabe.
- **Nicht offiziell:** Diese Läufe hat der Betreiber selbst durchgeführt; sie
  stehen nicht in der Rangliste.
- Zeichen- oder Tokenzählungen sind keine Abrechnung. Die Formel ist die der
  Rangliste, damit der Vergleich fair ist; Rechnungsbeträge stehen getrennt.
