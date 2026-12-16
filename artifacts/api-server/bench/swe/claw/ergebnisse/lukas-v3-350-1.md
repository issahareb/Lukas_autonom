# Claw-SWE-Bench: Lukas v3, alle 350 Aufgaben

Lauf am 16. Dezember 2026 mit dem offiziellen Harness, Modell DeepSeek-V4.1-Flash
über OpenRouter (wie in der Rangliste), ein Lauf (pass@1).

## Ergebnis

| Teil | Lauf | gelöst | Quote |
|---|---|--:|--:|
| `verified_mini_50` (Python) | `lukas-v3-mini50-1` | 43 / 50 | 86,0 % |
| Multilingual (Java, Go, Rust, JS/TS, C/C++, Ruby, PHP) | `lukas-v3-ml300-1` | 246 / 300 | 82,0 % |
| **Alle 350** | `lukas-v3-350-1` | **289 / 350** | **82,6 %** |

Bewertet wurden 349 von 350 Aufgaben: `valkey-io__valkey-928` endete am
Zeitlimit mit leerem Patch und zählt als nicht gelöst.

## Tokens und Kosten

| Lauf | Eingang frisch | aus Cache | Ausgabe | Cache-Anteil | Formel der Rangliste | tatsächlich (OpenRouter) | Ø Zeit pro Aufgabe |
|---|--:|--:|--:|--:|--:|--:|--:|
| mini50 | 3,56 Mio. | 88,6 Mio. | 1,48 Mio. | 96,1 % | 3,38 $ | 2,28 $ | — |
| ml300 | 20.071.705 | 464.943.751 | 7.987.751 | 95,9 % | 18,40 $ | 12,10 $ | 277 s |
| **350** | **23.633.131** | **553.589.065** | **9.467.085** | **95,9 %** | **21,77 $** | **14,38 $** | 271 s |

Formel der Rangliste (fester DeepSeek-Listenpreis, nicht die Rechnung):
`(eingang_frisch × 0,30 + cache × 0,006 + ausgabe × 1,20) / 1.000.000` in $.
Herleitung und Einordnung: [`docs/benchmark-kosten.md`](../../../../../../docs/benchmark-kosten.md).

Der Schlüssel hat an diesem Tag insgesamt 17,48 $ verbraucht. Darin sind der
v2-Lauf über 50 Aufgaben, die verworfenen ersten Versuche der wiederholten
Aufgaben und Kurztests enthalten.

## Vergleich mit der Rangliste (gleiches Modell)

| System | gelöst | Kosten 350 (Formel) | pro gelöster Aufgabe |
|---|--:|--:|--:|
| **Lukas v3** (1 Lauf) | **82,6 %** | **21,77 $** | **0,075 $** |
| Hermes Agent | 81,7 % | 36 $ | 0,126 $ |
| OpenClaw | 79,8 % | 50 $ | 0,179 $ |
| nanobot | 79,6 % | 78 $ | 0,280 $ |
| DeepSeek Harness | 76,5 % | 41 $ | 0,153 $ |
| ZeroClaw | 76,1 % | 99 $ | 0,372 $ |
| Meta-Harness | 74,9 % | 13 $ | 0,050 $ |
| GenericAgent | 71,5 % | 12 $ | 0,048 $ |

Die Ranglistenwerte sind Mittel aus 3 Läufen, so übernommen wie veröffentlicht.

**Vorbehalte:**

- Ein Lauf über 350 Aufgaben schwankt um etwa ±2 Prozentpunkte. Der Vorsprung
  auf Hermes liegt im Rauschen.
- Die Agenten der Rangliste liefen mit festem `reasoning_effort: xhigh`. Lukas
  nutzt die Voreinstellung des Modells und hebt die Denktiefe erst nach
  Fehlschlägen an. Das weicht vom Protokoll ab und erklärt einen Teil des
  Kostenvorteils.
- Kein offizieller Eintrag.

## Wiederholung nach leerem OpenRouter-Konto

Ab etwa 14:03 UTC lieferte OpenRouter für alle Aufrufe 402 „Insufficient
credits“: Das Kontoguthaben war leer, das Schlüssel-Limit war nicht erreicht.
18 Aufgaben brachen ab (`model_error`). Nach dem Aufladen wurden 16 davon
einmal wiederholt. Das ist die Regel für Infrastruktur-Abbrüche: Wiederholt
wird nie eine Aufgabe, an der Lukas selbst gescheitert ist.

| Gruppe | Aufgaben | Ergebnis im zweiten Versuch |
|---|---|---|
| A: Abbruch in Runde 0, kein Bericht (12) | tokio-4384, coreutils-6731, valkey-1499, valkey-1842, valkey-790, vuejs/core-11589, -11739, -11870, -11915 | gelöst (9) |
| | coreutils-6377, vuejs/core-11899 | Patch abgegeben, nicht gelöst |
| | valkey-928 | Zeitlimit, leerer Patch, nicht gelöst |
| B: Abbruch mitten im Lauf, vom Framework als `patch_collected` eingetragen (4) | axum-1730, tokio-6551 | gelöst |
| | coreutils-6575, coreutils-6690 | nicht gelöst |
| C: abgebrochen, aber trotzdem gelöst (2) | axum-1119, coreutils-6682 | nicht wiederholt, erstes Ergebnis bleibt |

Für die wiederholten Aufgaben zählen Ergebnis und Kosten des zweiten Versuchs.
Vor dem Nachholen standen 278 von 350 (79,4 %).

## Was nicht mehr vorliegt

Gelaufen ist der Benchmark auf einem gemieteten Server, der danach gelöscht
wurde. Mit ihm sind die Berichte pro Aufgabe weg, also Patches, Transkripte
und `report.json` der Auswertung. Die Zahlen oben stammen aus den
Zusammenfassungen, die das Auswerteskript am Ende des Laufs ausgegeben hat.
Nachprüfbar ist der Lauf daher nur noch in der Summe. Ein neuer Lauf mit dem
Adapter in `bench/swe/` würde die Einzelberichte wieder erzeugen.
