# Direkt mit der Prüfung beginnen

[English](START.md) · [Übersicht der Unterlagen](README.de.md) · [Prüfvorschlag](../engineering/FIT-REVIEW.de.md) · [Aufgaben für Testpersonen](USER-STUDY.de.md)

Drei Teile lassen sich getrennt starten. Für A und B braucht ihr weder uns noch ein Konto, einen API-Schlüssel oder ein Modell. C prüft Antworten mit echten Menschen und braucht eine Vereinbarung.

| Teil | Was ihr braucht | Dauer | Was ihr danach wisst |
|---|---|---|---|
| **A · Kurztest** | Ubuntu 24.04, Node 24, PostgreSQL 16, 10 GiB freier Platz, ein eigenes Konto ohne Rechte | Vorbereitung ca. 30 Sekunden, Test ca. 1 Minute | Rechte von 50 Testkonten, Abruf von 100 Korrekturen, Wiederherstellung in einem zweiten Datenbankcluster |
| **B · Rechte, Abstürze, Wiederherstellung** | Linux mit Bash, Node 22, PostgreSQL 16, Chromium für die Browserprüfungen | unter 20 Minuten ohne Dauerlauf | Getrennte Firmen, begrenzte Freigaben, keine doppelte Außenwirkung nach einem Absturz |
| **C · Aufgaben mit Testpersonen** | Eigene Testinstanz, Modellzugang mit Kostenlimit, Teilnehmende, Einwilligung | ca. 60 Minuten je Person | Ob Antworten stimmen, verständlich sind und Menschen die Kontrolle behalten |

Der [30-Tage-Lauf](../engineering/UBUNTU-30-DAYS.de.md) folgt auf einen bestandenen Kurztest.

## A · Kurztest

Folgt dem Abschnitt „Ausführung“ im [Ubuntu-Auftrag](../engineering/UBUNTU-30-DAYS.de.md#ausführung) bis einschließlich `run_review smoke --wait`. Setzt `REV` auf den Commit, den ihr prüfen wollt.

Bestanden ist der Test, wenn `status.json` den Wert `PASS` enthält und alle Prüfsummen stimmen. Bei `HOLD` fehlt eine Voraussetzung. Der Grund steht dahinter.

## B · Rechte, Abstürze und Wiederherstellung

Folgt der [Prüfanleitung](../engineering/INDEPENDENT-REVIEW.md) von oben nach unten. Die Befehle für den Abschluss stehen unter „Release review“. `fresh-recovery.sh` legt eigene Datenbankcluster an und läuft deshalb nur mit einem Konto ohne Administratorrechte.

## C · Aufgaben mit Testpersonen

```bash
git clone https://github.com/issahareb/Lukas_autonom.git && cd Lukas_autonom
git checkout --detach "$REV"
npm ci --no-audit --no-fund
npm run build
LUKAS_REQUIRE_MODEL_BUDGET=true npm run start:local
```

Das Bauen dauert rund zwei Minuten, weil dabei alle Tests ohne Datenbank laufen. Danach ist die Oberfläche auf demselben Rechner unter `http://127.0.0.1:5000` erreichbar. Daten liegen nur im Ordner `.lukas-daten`. Ohne Modellzugang startet die Oberfläche, Antworten gibt es dann keine. Durch `LUKAS_REQUIRE_MODEL_BUDGET=true` gilt das Monatsbudget aus der Einrichtung auch für Chats.

Zwölf Aufgaben, Beispielunterlagen, Lösungen und einen Erfassungsbogen enthält [der Leitfaden für Testpersonen](USER-STUDY.de.md).

## Was wir selbst schon nachgestellt haben

Am 29. Dezember 2026 haben wir den Weg A und B auf einem frischen Klon von [`6604f17a`](https://github.com/issahareb/Lukas_autonom/tree/6604f17a4e390deafd549965535e15e304a01e15) mit vier Prozessorkernen befolgt. Das ist eine Eigenprüfung und ersetzt eure nicht.

- **A bestanden.** 100 von 100 Korrekturen, 50 Testkonten in fünf Gruppen und 20.019 Datensätze im zweiten Cluster. Das sind dieselben Zahlen wie im Prüfvorschlag vom 26. Dezember. Unser Container hat kein systemd. Wir haben die Abschottung mit einem eigenen Netz-Namensraum und `no-new-privs` nachgebildet.
- **B bestanden.** Alle Befehle für Rechte, Abstürze und Wiederherstellung liefen durch. Den Isolationslauf haben wir auf 60 Sekunden verkürzt.
- **C nur technisch geprüft.** Bauen und Starten funktionieren. Die Lösungen sind nachgerechnet. Mit Testpersonen oder einem Modell haben wir die Aufgaben noch nicht durchgeführt.
- **Nicht ausgeführt.** 24 Stunden, 30 Tage, eine Produktivwiederherstellung und die Docker-Befehlsgrenze auf einem eigenen Rechner.

## Einordnung in die sechs Dimensionen des Fraunhofer IAIS

Das [Fraunhofer IAIS](https://www.iais.fraunhofer.de/content/dam/iais/publikationen/studien-und-whitepaper/2023/Fraunhofer_IAIS_Whitepaper_KI-Prueftools.pdf) nennt sechs Dimensionen vertrauenswürdiger KI. Die Tabelle zeigt, womit ihr je Dimension beginnen könnt. Sie ist unsere Zuordnung und keine Bewertung durch das Institut.

| Dimension | Was ihr prüfen könnt | Was fehlt |
|---|---|---|
| Autonomie und Kontrolle | [Freigabestufen und Not-Stopp](../SECURITY-MODEL.de.md), [Freigabedemo](../../scripts/approval-demo/README.de.md), Aufgaben 7 bis 12 | Beobachtung mit unabhängigen Testpersonen |
| Fairness | Keine eigene Prüfung vorhanden | Testfälle mit gleichen Anliegen und unterschiedlichen Namen, Sprachen und Schreibweisen |
| Transparenz | Denkschritte, Quellen und Werkzeuge im Chat, [Aktionsbuch](../engineering/ACTION-EVIDENCE.md), Aufgaben 2, 5 und 6 | Bewertung, ob Laien die Anzeige verstehen |
| Verlässlichkeit | [Benchmarks mit allen Fehlschlägen](../benchmarks/README.md), Absturz- und Wiederanlauftests aus Teil B | Wiederholung durch Dritte, langer Betrieb |
| Sicherheit | [Sicherheitsmodell](../SECURITY-MODEL.de.md), [Prüfpunkte](../engineering/SECURITY-REVIEW.md), Aufgabe 6 | Penetrationstest durch eine unabhängige Stelle |
| Datenschutz | [Datenfluss je Anbieter](../operations/README.de.md#vor-der-anbieterwahl), [Betrieb mit europäischen oder lokalen Modellen](../operations/INFERENCE-MODES.md) | Rechtliche Prüfung für den konkreten Einsatz, Verträge mit Anbietern |

## Was vor Teil C zu klären ist

1. **Fester Stand.** Ein Commit oder eine veröffentlichte Version, die sich während der Prüfung nicht ändert.
2. **Verantwortung.** Wer die Studie leitet, wer Daten verarbeitet und wann sie gelöscht werden.
3. **Modell und Kosten.** Welcher Anbieter, welches Modell und welches Limit. Texte aus dem Chat gehen an diesen Anbieter.
4. **Teilnehmende.** Anzahl, Vorwissen und Einwilligung. Die Aufgaben nutzen nur erfundene Unterlagen.
5. **Bewertung.** Euer Verfahren hat Vorrang vor unserem Erfassungsbogen. Das Fraunhofer FIT beschreibt ein eigenes [nutzerzentriertes Qualitätsmodell für KI-Systeme](https://www.fit.fraunhofer.de/en/business-areas/human-centered-engineering-and-design/HCED_Industry/usable-ai.html).

Fragen und Befunde bitte über die [Projektkontakte](../../SECURITY.md). Sicherheitslücken immer vertraulich.
