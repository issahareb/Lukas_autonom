# Claw-SWE-Bench — Lukas (Lauf `lukas-mini10-1`)

Datensatz: SWE-bench Verified · Teilmenge: `mini10.txt` (10 Instanzen aus dem offiziellen `verified_mini_50`: 5 Django, 5 Sphinx) · Modell: Lukas' Standard-Code-Route · Auswertung: offizielles SWE-bench-Harness (swebench 4.1, vorgebaute Images) · 2026-12-15

**Gelöst: 7 / 10** · Fehler: 0 · leere Patches: 0

Tokens gesamt: 181.245 Eingang frisch, 537.512 aus Cache (74 % des Eingangs), 16.037 Ausgabe

| Instanz | Ergebnis | Runden | Zeit | Patch | Eingang frisch | Cache | Ausgabe |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django-11880 | ✅ | 10 | 92s | 460 B | 11468 | 42390 | 1308 |
| django__django-11951 | ✅ | 10 | 106s | 876 B | 11306 | 49411 | 1541 |
| django__django-11964 | ✅ | 9 | 55s | 430 B | 17015 | 36112 | 1277 |
| django__django-12193 | ✅ | 9 | 72s | 558 B | 9112 | 41342 | 1181 |
| django__django-12209 | ✅ | 13 | 156s | 3602 B | 17734 | 87107 | 2458 |
| sphinx-doc__sphinx-10323 | ✅ | 8 | 77s | 1504 B | 9119 | 36943 | 1316 |
| sphinx-doc__sphinx-10435 | ❌ | 9 | 124s | 971 B | 14896 | 37192 | 1813 |
| sphinx-doc__sphinx-8269 | ❌ | 14 | 83s | 629 B | 29350 | 72184 | 1530 |
| sphinx-doc__sphinx-8475 | ❌ | 13 | 112s | 1072 B | 25514 | 66168 | 1296 |
| sphinx-doc__sphinx-8721 | ✅ | 14 | 138s | 1783 B | 35731 | 68663 | 2317 |

## Gegenprobe der drei ungelösten Instanzen

Dieselbe Auswertung mit den **offiziellen Gold-Patches** ergibt in dieser
Umgebung ebenfalls **0 / 3**: Die Auswertungs-Container haben hier kein
Internet, und einige PASS_TO_PASS-Tests rufen externe Seiten ab
(`test_build_linkcheck` → google.com, `test_latex_images` → entferntes Bild).

| Instanz | Lukas: Ziel-Tests (FAIL_TO_PASS) | fehlschlagende Bestands-Tests | Gold-Patch hier |
|---|---|---|---|
| sphinx-doc__sphinx-8269 | alle bestanden | nur linkcheck (Netz) | dieselben scheitern |
| sphinx-doc__sphinx-8475 | alle bestanden | nur linkcheck (Netz) | dieselben scheitern |
| sphinx-doc__sphinx-10435 | `test_latex_code_role` **scheitert** | test_latex_images (Netz) | nur test_latex_images |

Lesart: Offiziell 7/10. Zwei weitere sind in der Sache gelöst und scheitern
nur am fehlenden Netz (mit Netz zu bestätigen); `sphinx-10435` ist ein echter
Fehlschlag. Von den Instanzen, die hier überhaupt lösbar sind, hat Lukas alle
gelöst.

Einordnung: 10 Instanzen sind eine kleine Stichprobe (eine gelöste Instanz = 10 Prozentpunkte). Für einen belastbaren Vergleich mit anderen Agenten: `bash lauf.sh <run_id> <claw-swe-bench>/config/verified_mini_50.txt` (50 Instanzen) bzw. der volle Verified-Satz (500).
