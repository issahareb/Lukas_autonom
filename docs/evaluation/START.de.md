# Direkt mit der Prüfung beginnen

[English](START.md) · [Übersicht der Unterlagen](README.de.md) · [Prüfvorschlag](../engineering/FIT-REVIEW.de.md) · [Aufgaben für Testpersonen](USER-STUDY.de.md)

**Ausgabe vom 2. Januar 2027 für [v0.9.0](https://github.com/issahareb/Lukas_autonom/tree/f7daea40697ecd02d0e4272cc83f7d9dca680018)** · Nur selbst gehostete Installationen von Personal und Enterprise. Die iPhone-App, L.U.K.A.S. Cloud und spätere Änderungen sind ausgeschlossen. Verwendet den folgenden Commit für alle drei Teile. Bewahrt diese Anleitung und die Dateien für Teil C getrennt vom Quellcode auf, da im Tag noch die ältere Dokumentation liegt.

```bash
export REV=f7daea40697ecd02d0e4272cc83f7d9dca680018
```

Für A und B braucht ihr weder einen Anbieterzugang noch einen API-Schlüssel oder ein Modell. C prüft Antworten mit echten Menschen und braucht eine Vereinbarung.

| Teil | Was ihr braucht | Dauer | Was ihr danach wisst |
|---|---|---|---|
| **A · Kurztest** | Ubuntu 24.04, Node 24, PostgreSQL 16, 10 GiB freier Platz, ein eigenes unprivilegiertes Konto | Einige Minuten nach der Einrichtung | Rechte von 50 Testkonten, Abruf von 100 Korrekturen, Wiederherstellung in einem zweiten Datenbankcluster |
| **B · Rechte, Abstürze, Wiederherstellung** | Linux mit Bash, Node 22 oder 24, PostgreSQL 16, Chromium für die Browserprüfungen | abhängig vom Testrechner | Getrennte Firmen, begrenzte Freigaben, keine doppelte Außenwirkung nach einem Absturz |
| **C · Aufgaben mit Testpersonen** | Eigene Testinstanz, Modellzugang mit Kostenlimit, Teilnehmende, Einwilligung | ca. 60 Minuten je Person | Ob Antworten stimmen, verständlich sind und Menschen die Kontrolle behalten |

Der [30-Tage-Lauf](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/UBUNTU-30-DAYS.de.md) folgt auf einen bestandenen Kurztest.

## A · Kurztest

Prüft zuerst alle Vorbedingungen. Folgt dann dem Abschnitt „Ausführung“ im [Ubuntu-Auftrag](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/UBUNTU-30-DAYS.de.md#ausführung) bis einschließlich der Prüfsummenkontrolle direkt nach `run_review smoke --wait`. Für den Kurztest vor `run_review month` stoppen.

Bestanden ist der Test für diesen Commit, wenn die Unit mit Exitcode 0 endet, `status.json` den Wert `PASS` enthält und alle Prüfsummen stimmen. Bei `HOLD` fehlt eine Voraussetzung. Der Grund steht dahinter.

## B · Rechte, Abstürze und Wiederherstellung

Wechselt in einer frischen Arbeitskopie mit `git checkout --detach "$REV"` zum festen Stand. Prüft ihn mit `test "$(git rev-parse HEAD)" = "$REV"`. Folgt der [Prüfanleitung](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/INDEPENDENT-REVIEW.md). Die Befehle für den Abschluss stehen unter „Release review“. `fresh-recovery.sh` legt eigene Datenbankcluster an und läuft deshalb nur mit einem Konto ohne Administratorrechte.

Für die kurze Wiederholung im Abschnitt „Measure elapsed time“ vorab `ENTERPRISE_TEST_SECONDS=60` wählen. Der 24-Stunden-Lauf bleibt ein eigener Auftrag. Die Abhängigkeitsprüfung mit Netzwerkzugang getrennt von den isolierten Funktionstests ausführen und alle Exitcodes dokumentieren.

## C · Aufgaben mit Testpersonen

**Voraussetzung für die Studie** ist ein erfolgreicher vollständiger Build. Bei unveränderten npm-Befunden blockiert die Abhängigkeitsprüfung von v0.9.0 diesen Schritt. Wir haben für A und B nur die benötigten Komponenten lokal vorbereitet. Teil C bleibt bis zur Klärung offen. Die Prüfung im Build nicht umgehen.

```bash
set -euo pipefail
git clone https://github.com/issahareb/Lukas_autonom.git
cd Lukas_autonom
git checkout --detach "$REV"
test "$(git rev-parse HEAD)" = "$REV" || exit 1
npm ci --no-audit --no-fund
npm run build
LUKAS_REQUIRE_MODEL_BUDGET=true npm run start:local
```

Nach erfolgreichem Build und Start ist die Oberfläche auf demselben Rechner unter `http://127.0.0.1:5000` erreichbar. Die lokale Datenbank liegt im Ordner `.lukas-daten`. Ohne Modellzugang startet die Oberfläche, Antworten gibt es dann keine. Durch `LUKAS_REQUIRE_MODEL_BUDGET=true` gilt das Monatsbudget aus der Einrichtung auch für Chats.

Zwölf Aufgaben, Beispielunterlagen, Lösungen und einen Erfassungsbogen enthält [der Leitfaden für Testpersonen](USER-STUDY.de.md).

## Eigenprüfung am 2. Januar 2027

Die [Messwerte und Rückgabecodes](results/v0.9.0-2027-01-02.json) stammen vom Projektteam. Sie gelten für den oben genannten Commit. Eine unabhängige Prüfung steht aus. Eine Bestätigung oder Zertifizierung durch Fraunhofer FIT liegt uns nicht vor.

### A · Ubuntu-Kurztest bestanden

Am 2. Januar 2027 bestand der [unveränderte Tag v0.9.0](https://github.com/issahareb/Lukas_autonom/actions/runs/53244611095/job/164887561824) den formalen Kurztest von 03:53:11 bis 03:53:57 UTC. Ein eigener unprivilegierter Nutzer führte das unveränderte Prüfskript in einer isolierten systemd-Unit auf Ubuntu 24.04.5 LTS mit Node 24.22.3 und PostgreSQL 16.16 aus. Die Unit endete mit Exitcode 0. `status.json` bestätigte Commit, Modus `smoke` und `PASS`. Alle zehn Prüfsummen stimmten. Beide Auswertungen wurden am selben Build wiederholt.

Der [separate Lauf für den Korrekturentwurf](https://github.com/issahareb/Lukas_autonom/actions/runs/53244611095/job/164887562218) auf Commit `b34ef515d73d` bestand auf einem zweiten Rechner mit denselben Prüfkriterien. Die [Ergebnisse und Prüfsummen beider Läufe](results/ubuntu-smoke-2027-01-02.json) sind nach Commit getrennt. Der Ubuntu-Kurztest umfasst weder die npm-Sicherheitsprüfung noch die Enterprise-Browserprüfung aus Teil B.

Beim früheren lokalen Versuch auf Debian 13 meldete der Starter `HOLD POSTGRES` (Exitcode 2). Die dort mit lokal entpacktem PostgreSQL 16.16 wiederholten Einzelprüfungen bleiben im ursprünglichen Protokoll erhalten. Die folgende Tabelle fasst die Ergebnisse des Ubuntu-Laufs für v0.9.0 zusammen.

| Messung | Beobachtung |
|---|---|
| Korrekturen in fünf Datenbanken | Vorher 0/100, nach Freigabe 100/100, nach Neustart 100/100, pausiert 0/100. Keine Fehlübertragung, kein Modellaufruf. Gemessen wurde die Auswahl der Hinweise im Kontext. |
| Firmenkonten | 50 Konten in fünf Gruppen, 170 Anfragen, sieben erwartete Ablehnungen, ein Neustart. |
| Dokumente, Rollen und Personal | Drei Kurzläufe mit je drei Zyklen. Zusammen 144 Anfragen, 48 Ablehnungen und drei Neustarts. Keine gemeinsame Mindestdauer gefordert oder nachgewiesen. |
| Wiederherstellung | Im zweiten Cluster auf demselben Rechner 20.019 Datensätze in 22 Tabellen, vier Sequenzen und vier Aktionen geprüft. Zwei Starts blockiert, kein automatischer Neuversand. Eine nach der Sicherung angelegte Zeile fehlte erwartungsgemäß. |
| Gegenprüfung | Semantischer Speicher, `verify-readiness.mjs` im Modus `smoke` und `soak-review.mjs` mit Mindestdauer 0 erfolgreich. Alle zehn SHA-256-Prüfsummen stimmten. |

### B · Lokale Prüfung von Sicherheit und Wiederanlauf

| Teilprüfung | Beobachtung |
|---|---|
| Freigaben | Die 87 Fälle in `check-consent.mjs` bestanden. Für `browser_do` prüften sie unter anderem R3, einen geänderten Plan, einen Sitzungs- oder Gesprächswechsel und die erneute Verwendung einer Freigabe. Die SQL-Prüfung erlaubte bei acht parallelen Einlösungen genau eine. |
| Abstürze | Die vollständige `crash-matrix.mjs` ohne `--smoke` umfasste 105 Prozessabbrüche. 30 Aktionen wurden als bestätigt und 35 als ungeklärt erfasst. Keine doppelte Wirkung und keine falsche Erfolgsmeldung. Auch 15 verlorene Antworten führten zu keinem Duplikat. |
| Kontentrennung | Die separate Isolationsprüfung mit 60 Sekunden Sollzeit lief 63 Sekunden. Die Gegenprüfung bestätigte 13 Zyklen, 189 Anfragen, 64 Ablehnungen und einen Neustart. |
| Wiederherstellung | `fresh-recovery.sh` entfernte den Quellcluster vor der Wiederherstellung. Personal prüfte 69 Tabellen und erkannte einen falschen Prüfwert sowie einen gekürzten Verlauf. Enterprise bestätigte die 20.019 Datensätze im neuen Cluster. |
| Weitere Prüfungen | Zeitzonen für Zustellungen und Aufträge, SMS-Abbruch, Auftragsneustart, MCP-Rechte, lokaler SSH-Transport, Hostregeln und instanzübergreifender Not-Stopp liefen erfolgreich durch. |

**Wiederholungen.** Der vorinstallierte Chromium-Starter fand die Programmdatei nicht. Mit Chromium 153 bestanden die Freigabedemo und der SSO-Test. Bei der Enterprise-Prüfung war der Dienst nach der festen Wartezeit von 1,6 Sekunden einmal nicht erreichbar. Bei der Wiederholung mit einer leeren Datenbank und ohne parallele Prüfläufe bestand derselbe Test. Der ursprüngliche Test fragte den Status nach einer festen Wartezeit ab. Wie lange der Dienst im Fehlerfall tatsächlich brauchte, wurde nicht gemessen.

**Abhängigkeiten.** Die strenge npm-Prüfung schlug fehl. Der gesamte Paketbaum enthielt drei hoch und drei mittel eingestufte Pakete. Im Laufzeitumfang lag ein hoher Befund vor, der in diesen sechs bereits enthalten ist. Im separaten Browserdienst meldete npm keinen Befund. Diese Momentaufnahme belegt keine konkrete Ausnutzung. `npm ls --all` meldete zusätzlich acht bereits dokumentierte Abweichungen bei Peer-Abhängigkeiten. Die lokalen Kompatibilitätsprüfungen liefen durch. Vor einer Freigabe müssen die Befunde bewertet und nachgeprüft werden.

**Nachprüfung außerhalb des Tags.** [Entwurf #326](https://github.com/issahareb/Lukas_autonom/pull/326) legt die bereits auf `main` aufgelösten Paketversionen als Mindeststände fest. Die strenge npm-Prüfung sowie die Prüfung des Browserdienstes meldeten dort null Befunde. Der Neustarttest wartet auf das Ende des vorherigen Prozesses und eine gültige Bereitschaftsantwort. Die lokale Wiederholung mit PostgreSQL und Chromium bestand. Der ursprüngliche Tag bleibt unverändert.

Offen bleiben der 24-Stunden- und der 30-Tage-Lauf, die Prüfung der Docker-Isolation auf einem eigenen Testrechner, eine Produktionswiederherstellung und die unabhängige Sicherheitsbewertung. Für diese Wiederholung wurden weder Testabdeckung noch Mutationsrate erhoben.

### C · Studienunterlagen

Wir haben die Angebotsbeträge, den Aufbaupreis und die Kalenderlösung nachgerechnet. Am Dienstag, dem 16. Januar 2029, beträgt die längste Lücke 30 Minuten. Die Termine überschneiden sich von 10:00 bis 10:30 Uhr. Teil C mit Modell und Testpersonen steht aus.

## Einordnung in die sechs Dimensionen des Fraunhofer IAIS

Das [Fraunhofer IAIS](https://www.iais.fraunhofer.de/content/dam/iais/publikationen/studien-und-whitepaper/2023/Fraunhofer_IAIS_Whitepaper_KI-Prueftools.pdf) nennt sechs Dimensionen vertrauenswürdiger KI. Die Tabelle zeigt, womit ihr je Dimension beginnen könnt. Sie ist unsere Zuordnung und keine Bewertung durch das Institut.

| Dimension | Was ihr prüfen könnt | Was fehlt |
|---|---|---|
| Autonomie und Kontrolle | [Freigabestufen und Not-Stopp](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/SECURITY-MODEL.de.md), [Freigabedemo](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/scripts/approval-demo/README.de.md), Aufgaben 7 bis 12 | Beobachtung mit unabhängigen Testpersonen |
| Fairness | Keine eigene Prüfung vorhanden | Testfälle mit gleichen Anliegen und unterschiedlichen Namen, Sprachen und Schreibweisen |
| Transparenz | Denkschritte, Quellen und Werkzeuge im Chat, [Aktionsbuch](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/ACTION-EVIDENCE.md), Aufgaben 2, 5 und 6 | Bewertung, ob Laien die Anzeige verstehen |
| Verlässlichkeit | [Benchmarks mit allen Fehlschlägen](../benchmarks/README.md), Absturz- und Wiederanlauftests aus Teil B | Wiederholung durch Dritte, langer Betrieb |
| Sicherheit | [Sicherheitsmodell](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/SECURITY-MODEL.de.md), [Prüfpunkte](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/engineering/SECURITY-REVIEW.md), Aufgabe 6 | Penetrationstest durch eine unabhängige Stelle |
| Datenschutz | [Datenfluss je Anbieter](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/operations/README.de.md#vor-der-anbieterwahl), [Betrieb mit europäischen oder lokalen Modellen](https://github.com/issahareb/Lukas_autonom/blob/f7daea40697ecd02d0e4272cc83f7d9dca680018/docs/operations/INFERENCE-MODES.md) | Rechtliche Prüfung für den konkreten Einsatz, Verträge mit Anbietern |

## Was vor Teil C zu klären ist

1. **Fester Stand.** Ein Commit oder eine veröffentlichte Version, die sich während der Prüfung nicht ändert.
2. **Verantwortung.** Wer die Studie leitet, wer Daten verarbeitet und wann sie gelöscht werden.
3. **Modell und Kosten.** Welcher Anbieter, welches Modell und welches Limit. Texte aus dem Chat gehen an diesen Anbieter.
4. **Teilnehmende.** Anzahl, Vorwissen und Einwilligung. Die Aufgaben nutzen nur erfundene Unterlagen.
5. **Bewertung.** Euer Verfahren hat Vorrang vor unserem Erfassungsbogen. Das Fraunhofer FIT beschreibt ein eigenes [nutzerzentriertes Qualitätsmodell für KI-Systeme](https://www.fit.fraunhofer.de/en/business-areas/human-centered-engineering-and-design/HCED_Industry/usable-ai.html).

Fragen und Befunde bitte über die [Projektkontakte](../../SECURITY.md). Sicherheitslücken immer vertraulich.
