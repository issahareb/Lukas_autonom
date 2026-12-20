# Claw-SWE-Bench — Lukas (Lauf `lukas-denkweg-probe2`)

Instanzen: 3 aus `denkweg-probe.txt` · offizielles SWE-bench-Harness · Lukas' Arbeitscontainer ohne Netz, Auswertungs-Container mit Internet

**Gelöst: 3 / 3 (100.0 %)** · ausgewertet: 3

Tokens: 115.336 Eingang frisch, 1.233.252 aus Cache (91.4 % Cache-Anteil), 43.357 Ausgabe · Ø 107 s pro Instanz

| Instanz | Ergebnis | Runden | Zeit | Patch | Eingang frisch | Cache | Ausgabe |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django-11815 | ✅ | 21 | 55s | 775 B | 15190 | 151908 | 6303 |
| sphinx-doc__sphinx-10323 | ✅ | 36 | 112s | 2371 B | 51024 | 447488 | 12314 |
| sphinx-doc__sphinx-10435 | ✅ | 28 | 153s | 566 B | 49122 | 633856 | 24740 |

## Zum Vergleich: Rangliste mit DeepSeek-V4.1-Flash

| System | gelöst (Pass@1) | Cache-Anteil |
|---|--:|--:|
| Hermes Agent | 81.7 % | 96.9 % |
| OpenClaw | 79.8 % | 97.3 % |
| nanobot | 79.6 % | 84.2 % |
| DeepSeek Harness | 76.5 % | 96.3 % |
| ZeroClaw | 76.1 % | 95.3 % |
| Meta-Harness | 74.9 % | 86.6 % |
| GenericAgent | 71.5 % | 88.1 % |

Achtung: Die Ranglistenwerte sind Mittel aus 3 Läufen über **alle 350 Instanzen** (50 Verified-Mini in Python + 300 Multilingual in Java, Go, Rust, JS/TS, C/C++, Ruby, PHP). Werte nur für die 50 Verified-Mini-Instanzen veröffentlicht die Rangliste nicht. Ein Lauf über einen Teil ist ein Hinweis, kein Ranglistenplatz.
