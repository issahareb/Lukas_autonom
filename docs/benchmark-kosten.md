# Claw-SWE-Bench: Kosten nach der Formel der Rangliste

Stand: 16. Dezember 2026, 300er-Lauf noch nicht abgeschlossen (270 von 300 bewertet).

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
| v3, Multilingual (bisher) | 282 | 221 von 270 bewertet | 18,75 Mio. | 422,8 Mio. | 7,40 Mio. | 17,04 $ | 11,18 $ |
| **v3 zusammen (bisher)** | **332** | **264 von 320** | 22,31 Mio. | 511,5 Mio. | 8,88 Mio. | **20,42 $** | 13,46 $ |

Hochgerechnet auf alle 350 Aufgaben: **etwa 21,50 $** nach der Formel der
Rangliste (Nebenzeittarif: etwa 10,80 $; tatsächlich über OpenRouter: etwa 14,20 $).
Pro Aufgabe sind das 0,061 $, davon rund 52 % Ausgabe, 33 % frischer Eingang
und 15 % Cache-Lesen. Der Cache-Anteil am Eingang liegt bei 95,8 %.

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
| **Lukas v3 (hochgerechnet)** | **≈ 21,50 $** | **0,061 $** |
| Meta-Harness | 13 $ | 0,037 $ |
| GenericAgent | 12 $ | 0,034 $ |

Nach derselben Formel ist Lukas günstiger als Hermes, OpenClaw und die anderen
großen Agenten. Meta-Harness und GenericAgent sind günstiger als Lukas. Der
niedrige tatsächliche Betrag (13,46 $ bisher) kommt zum Teil vom günstigeren
OpenRouter-Anbieter, nicht nur von Lukas.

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
