# L.U.K.A.S. · 30-Tage-Dauertest

**Zwischenbericht · Tag 7 von 30** · Messstand 02.01.2027 um 12:50 UTC · Interner Test mit synthetischen Daten

Bis zum Kontrollpunkt an Tag 7 liegen alle 169 stündlichen Messpunkte einschließlich der Startmessung vor. Die automatische Überwachung meldete bis dahin keine Lücke. Die abschließende Prüfung steht noch aus.

## Was nach einer Korrektur erhalten blieb

Vor der Freigabe enthielt der Modellkontext in **0 von 100** Fällen die gesuchte Korrektur. Direkt nach der Freigabe, nach einem Prozessneustart und an Tag 7 waren es jeweils **100 von 100**. Geprüft wurden der Projektname und ein alternativer Name. Bei der Gegenprobe mit einem anderen Projekt zum gleichen Thema wurden **0 Korrekturen falsch übertragen**. Die nächste direkte Messung folgt an Tag 30. Danach wird geprüft, ob pausierte Hinweise aus dem Kontext verschwinden.

## Messwerte seit dem Start

| Tag | Datum (UTC) | Messpunkte | Prozessneustarts¹ | Anfragen² | Erwartete Ablehnungen² | Korrekturen direkt geprüft |
|---:|:---|---:|---:|---:|---:|:---|
| 7 | 02.01.2027 | 169 | 7 | 1.680.511 | 568.790 | 100/100 |

¹ Die Firmensimulation prüft 50 fiktive Beschäftigte in fünf Gruppen, gesperrte Konten, Dokumentrechte und Konflikte bei veralteten Änderungen. Die Neustarts betreffen den simulierten Anwendungsprozess. Der Server selbst blieb in Betrieb.

² Die drei parallelen Zugriffstests wiederholen definierte Prüffälle. Die Zahlen sind kumulativ. Erwartete Ablehnungen sind in den Anfragen enthalten und umfassen auch absichtlich erzeugte Fehlerantworten. Die separaten Anfragen der Firmensimulation sind hier ausgenommen.

| Zugriffstest | Anfragen | Davon erwartete Ablehnungen |
|:---|---:|---:|
| Dokumentzugriff | 1.458.254 | 488.094 |
| Rollen und Rechte | 181.570 | 70.609 |
| Persönliche Installation | 40.687 | 10.087 |

## Wiederherstellung

Einmalig zu Beginn wurden 20.019 Datensätze aus 22 Tabellen in einem getrennten PostgreSQL-Testcluster wiederhergestellt und mit dem Sicherungsstand verglichen. Ein absichtlich erst nach der Sicherung angelegter Eintrag fehlte erwartungsgemäß. Zwei unklare Abläufe blieben gesperrt. Es gab keine automatische erneute Versendung.

## Aussagekraft und Reproduktion

Die Messungen zeigen, wann freigegebene Hinweise im richtigen Projektkontext bereitstanden. Der Test lief isoliert ohne Modellaufrufe und ohne Kundendaten. Antwortqualität, Modelltraining, reale Nutzerlast und Verfügbarkeit im Produktivbetrieb lassen sich daraus nicht ableiten. Eine unabhängige Bestätigung steht aus.

Start am 26.12.2026 um 12:43 UTC · [Quellstand `1587aea99a10`](https://github.com/issahareb/Lukas_autonom/commit/1587aea99a1082757a21af5aa2a73f0aa5e4ef4b) · [Prüfprotokoll](https://github.com/issahareb/Lukas_autonom/blob/1587aea99a1082757a21af5aa2a73f0aa5e4ef4b/docs/engineering/UBUNTU-30-DAYS.de.md) · [Prüfung der Lernfälle und Zeitreihen](https://github.com/issahareb/Lukas_autonom/blob/1587aea99a1082757a21af5aa2a73f0aa5e4ef4b/scripts/verify-readiness.mjs) · [Auswertung der Zugriffstests](https://github.com/issahareb/Lukas_autonom/blob/1587aea99a1082757a21af5aa2a73f0aa5e4ef4b/artifacts/api-server/bench/regression/soak-review.mjs)

Vorgesehene Berichte an Tag 7, 14, 21 und 28. Der Abschlussbericht folgt nach der Endkontrolle, frühestens am 25.01.2027.
