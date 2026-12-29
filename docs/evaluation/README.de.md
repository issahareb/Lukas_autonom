# Unterlagen zur Evaluation

[English](README.md) · [Projektübersicht](../../README.de.md)

**[Direkt beginnen](START.de.md)** · Kurztest in zwei Minuten, technische Prüfung ohne Schlüssel oder Modell und [zwölf Aufgaben für Testpersonen](USER-STUDY.de.md).

## Welche Datei passt zu mir?

| Zielgruppe | Einstieg | Ziel |
|---|---|---|
| Fraunhofer FIT und andere unabhängige Prüfstellen | [Deutscher Prüfvorschlag (PDF)](LUKAS-Evaluation-DE.pdf) oder [englischer Prüfvorschlag (PDF)](LUKAS-Evaluation-EN.pdf) | Umfang und Abnahmekriterien für die unabhängige Evaluation festlegen. |
| Prüfer für Sicherheit und Zuverlässigkeit | [Vollständiges Prüfkit (ZIP)](https://raw.githubusercontent.com/issahareb/Lukas_autonom/326c6d365f605479994154a3cdb0fce80672096c/LUKAS-Review-Kit.zip) · [technisches Protokoll](../engineering/FIT-REVIEW.de.md) | Tests mit synthetischen Daten wiederholen und Abweichungen im leeren Prüfbogen erfassen. |
| Ubuntu-Betrieb | [30-Tage-Auftrag](../engineering/UBUNTU-30-DAYS.de.md) | Isolation, Wiederherstellung, Berechtigungen und Gedächtnis auf einem getrennten System prüfen. |
| Studien mit Testpersonen | [Zwölf Aufgaben mit Lösungen](USER-STUDY.de.md) | Antwortqualität, Verständlichkeit und Kontrolle durch Menschen beurteilen. |
| Pilotbetrieb | [Leitfaden zum Praxistest](../engineering/BUSINESS-PILOT.md) | Zeit, Fehler und Kosten pro abgeschlossenem Vorgang mit einem vereinbarten Ausgangswert vergleichen. |
| Betreiber | [Betriebsanleitung](../operations/README.de.md) · [vertrauliche Meldung](../../SECURITY.md) | Beurteilen, ob Schutzmaßnahmen und verbleibende Risiken zum Einsatz passen. |

## Stand der Nachweise

Die Prüfvorschläge und internen Tests stammen vom Projektteam und gehören zu [review-rc.1](https://github.com/issahareb/Lukas_autonom/releases/tag/review-rc.1). Sie beziehen sich auf einen [festen Quellstand](https://github.com/issahareb/Lukas_autonom/tree/1587aea99a1082757a21af5aa2a73f0aa5e4ef4b). Spätere Änderungen auf main brauchen eine neue Bewertung. Am 29. Dezember 2026 haben wir den Kurztest auf einem neueren Stand mit denselben Ergebnissen [wiederholt](START.de.md#was-wir-selbst-schon-nachgestellt-haben). Eine Bestätigung oder Zertifizierung durch ein Institut liegt nicht vor.

Der Lerntest misst die Auswahl von Kontext. Die Wiederherstellungsprobe nutzte synthetische Daten in zwei Clustern auf einem Rechner. Der Kurztest belegt keine 30 Tage Verfügbarkeit. Antwortqualität, ein echter Wiederherstellungstest und die unabhängige Prüfung stehen aus.

[Downloads mit SHA-256 prüfen](https://raw.githubusercontent.com/issahareb/Lukas_autonom/326c6d365f605479994154a3cdb0fce80672096c/SHA256SUMS). Eine Prüfsumme kann veränderte Dateien erkennen. Unabhängige Prüfer sollten ihren eigenen Build und die Originalprotokolle aufbewahren.
