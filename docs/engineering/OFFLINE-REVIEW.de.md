# L.U.K.A.S. lokal betreiben und prüfen

[English](OFFLINE-REVIEW.md) · [Code-Glossar](../GLOSSARY.md) · [Systemüberblick](../../README.de.md)

Deutsche Ausgabe · Revision 2 · geprüft am 18. Dezember 2026

## Erste Änderung in einer getrennten Kopie

Eine leere Arbeitskopie des zu prüfenden Stands mit vorhandenen Abhängigkeiten
laut Lockdatei verwenden. Die folgenden Prüfungen liefen unter Linux mit
Node 24.22.3. Für eine vollständige Installation gibt es die Anleitung zum
[Betrieb](../../README.de.md#betrieb). Für diese Prüfungen braucht keine
Produktinstanz zu laufen.

Zugangsdaten und Datenbankadressen aus der Testumgebung entfernen, externe
Verbindungen sperren und ausschließlich synthetische Gespräche verwenden.
Der letzte Test benötigt einen lokalen Datenbankport auf der Loopback-Adresse.
Die folgenden Befehle im Stammordner der Arbeitskopie ausführen.

```sh
set -eu
node node_modules/typescript/bin/tsc -b artifacts/api-server lib/api-client-react --pretty false
node node_modules/typescript/bin/tsc -p artifacts/lukas-ui/tsconfig.json --noEmit --pretty false
git ls-files -co --exclude-standard -z | node scripts/i18n-inventory.mjs --stdin --check
(
  cd artifacts/api-server
  for test in openapi policy-wahrheit erfolgsbeleg faktenpruefung tagesbudget \
              context-reuse retry-strategy websuche-wege memory-offline token-sparen kern
  do
    node "scripts/check-$test.mjs"
  done
)
(
  cd artifacts/lukas-ui
  NODE_ENV=test node ../../node_modules/vitest/vitest.mjs run --maxWorkers=2 --coverage
)
node scripts/check-pglite-protocol.mjs
```

Das Sprachinventar nennt Fundstellen und mögliche deutsche Bezeichner. Die
Prüfung kontrolliert für jeden erkannten direkten Aufruf von `t("…")` die
englische Übersetzung samt Platzhaltern. Freie JSX-Texte, Attribute, dynamische
Schlüssel und Modellanweisungen separat prüfen. Bei Änderungen beide Sprachen
und die automatische Wahl testen. Werkzeugnamen, Argumentvorschauen,
gespeicherte Schlüssel und URLs unverändert lassen. Für beide Sprachen die
tatsächliche Anfrage, Aktion und Fehleranzeige kontrollieren.

## Hinweise zum Betrieb

- **Freigaben.** Werkzeug und Argumente prüfen. Eine Einzelfreigabe gilt
  einmalig für diesen Aufruf. Eine Sitzungsfreigabe kann andere Argumente
  desselben Werkzeugs in der Unterhaltung einschließen, im Browser nur für eine
  Webseite. Standard sind 8 Stunden und 200 Aufrufe. Die Werte lassen sich über `LUKAS_AUFTRAG_MINUTEN` und
  `LUKAS_AUFTRAG_AUFRUFE` ändern. Für andere R3-Aktionen und `mcp_call` sind Einzelentscheidungen
  erforderlich. Der Server prüft den Geltungsbereich.
- **Stopp und Wiederaufnahme.** Den Not-Stopp im Dashboard auslösen und den
  gespeicherten Zustand über `GET /api/lukas/notstopp` kontrollieren. Bereits
  ausgeführte Schreibvorgänge oder angenommene Anfragen können bestehen bleiben.
  Bei unklarem Ausgang vor einer Wiederholung Zielsystem und Aktionsbuch
  abgleichen. Der ausführende Prozess setzt den Stopp sofort. Andere Prozesse
  lesen den Zustand regelmäßig neu ein.
- **Verbrauch.** `GET /api/lukas/verbrauch` verwendet UTC-Tage. Fehlende
  Belege und gemessene Nullwerte getrennt ausweisen. `LUKAS_LOCAL_BILLABLE=true`
  zählt einen kostenpflichtigen lokalen Proxy mit. `LUKAS_TAGESBUDGET_STOPP=0`
  deaktiviert den Stopp. Bei einer positiven Grenze pausieren automatische
  Starts, wenn der Zähler unlesbar ist oder bekannte Messlücken bestehen.
  Im Arbeitsspeicher vermerkte Lücken können beim Neustart verloren gehen.
  Ausdrückliche Betreiberanfragen bleiben möglich. Der [Budgetleitfaden](BUDGET.md)
  erklärt die getrennten Reservierungen pro Versuch und deren Grenzen.
- **Persönlicher Export.** `GET /api/lukas/sicherung/export` gibt nach Anmeldung
  sensible JSON-Daten aus. Verschlüsselt und privat aufbewahren. Vor dem
  Wiederherstellen in einer getrennten Kopie vollständiges JSON, das Format
  `lukas-export` und die Importvorschau prüfen. Tresorwerte und MCP-OAuth-Tokens
  sind ausgenommen. Freitext kann dennoch Geheimnisse enthalten. Der persönliche
  Export deckt ausgewählte Daten ab. Eine geprüfte Datenbanksicherung bleibt
  erforderlich.
- **Enterprise-Evaluation.** Für jede Organisation eine eigene Installation
  mit eigener Datenbank vorsehen. Der Betreiber legt die Kontogrenze fest.

## Konten in Enterprise

Wer die bisherige Grenze behalten möchte, setzt vor dem Update auf allen
Replikaten `ENTERPRISE_ACCOUNT_LIMIT=11`. Ohne die Variable oder mit
`unlimited` gibt es keine feste Obergrenze. Andere Werte müssen positive
ganze Zahlen sein. Ein Platz bleibt für die Geschäftsführung reserviert.
Aktive Konten mit gültigem Zugang und ungenutzte aktive Testeinladungen
belegen jeweils einen weiteren Platz. Die Kontoverwaltung zeigt die Belegung.

Die [Prüfung](../../services/enterprise/account-capacity.mjs) koordiniert
Anlage, Reaktivierung und die erste Testeinladung über PostgreSQL.
Bei voller Belegung antwortet die API auf eine Erhöhung mit HTTP 409
und `account_limit`. Eine neue Testeinladung beim Start braucht einen
freien Platz. Senken der Grenze entzieht bestehenden Konten keine Rechte.
Deaktivieren bleibt möglich. Tages- und Parallelitätsgrenzen für Aufträge
gelten unabhängig davon. Die Anzahl zugelassener Konten gibt keine Auskunft
über die Belastbarkeit bei gleichzeitiger Nutzung.

[Prüfanleitung für externe Gutachter](INDEPENDENT-REVIEW.md) · [Sicherheitshinweise](SECURITY-REVIEW.md)

## Wegweiser durch den Quellcode

| Modul | Einstieg | Prüfgegenstand |
|---|---|---|
| [Richtlinien](../../artifacts/api-server/src/lib/policy.ts) | `checkPolicy` | Rechte, Risiko und Freigabe je Aktion |
| [Erfolgsmeldungen](../../artifacts/api-server/src/lib/action-receipts.ts) | `unsupportedClaims` | Erkannte Behauptungen und Werkzeugergebnisse im selben Zug |
| [Autonomie](../../artifacts/api-server/src/lib/autonomy.ts) | `runAutonomyCycle` | Startbedingungen, Fortschritt, optionale Kontrolle |
| [Wissensansicht](../../artifacts/api-server/src/lib/brain.ts) | `baueGehirn`, `gehirnVault` | Graph und Export. Für die Suche siehe [memory-retrieval.ts](../../artifacts/api-server/src/lib/memory-retrieval.ts). |
| [Skills](../../artifacts/api-server/src/lib/skill-learning.ts) | `skillImportieren`, `skillPflege` | Import, Belege und Pflege |
| [Stimmung](../../artifacts/api-server/src/lib/emotion-engine.ts) | `computeAffect` | Aus Ereignissen berechnete Signale und ihre Grenzen |
| [Kontrolle](../../artifacts/api-server/src/lib/supervision.ts) | `pickReviewer`, `checkDraft` | Auswahl, Belege und Verbrauch. Die [Vorprüfung](../../artifacts/api-server/src/lib/autonomy-review.ts) hält eine Ablehnung in der Episode fest, ohne eine Modellmessung anzulegen. |
| [Faktenprüfung](../../artifacts/api-server/src/lib/fact-check.ts) | `pruefeSatz` | Belegte Zahlen und Quelltext. Weitergehende Aussagen brauchen Primärquellen. |
| [Tagesverbrauch](../../artifacts/api-server/src/lib/daily-budget.ts) | `budgetTor` | UTC-Zähler und Ausnahme für den Betreiber |

## Reichweite der Schutzmechanismen in Personal

- [Aktionsbelege](../../artifacts/api-server/src/lib/action-receipts.ts) erfassen typische deutsche und englische Aussagen zu E-Mails, SMS, Anrufen und Rückrufen. Ein Name allein identifiziert kein Postfach. Erkannte E-Mail-Adressen und SMS-Nummern werden abgeglichen. Der Start eines Anrufs lässt offen, ob jemand abgehoben hat. Wortlaut, Identitäten, Inhalte und Mengen sind nur teilweise prüfbar.
- [Einzelfreigaben](../../artifacts/api-server/src/lib/policy.ts) binden die Zustimmung an den vollständigen Plan. Die Vorschau im Dashboard umfasst bis zu 64 KiB. Auftragsfreigaben gelten weiter für mehrere Aktionen. Prüfe beim Update bestehende Freigaben und fordere Einzelfreigaben neu an.
- [Wiederaufnahme](../../artifacts/api-server/src/lib/run-recovery.ts) speichert Schritte nach ihrer Ausführung. Scheitert die Speicherung, stoppt der autonome Lauf vor dem nächsten Schreibzugriff. Eine externe Aktion kann bereits erfolgt sein. Prüfe vor einem erneuten Versuch den tatsächlichen Zustand am Ziel.
- [Gedächtnis](../../artifacts/api-server/src/lib/memory-writer.ts) verlangt unterschiedliche, nicht leere Quellenkennungen für den Aufstieg auf Stufe drei. Das Schema speichert nur die erste Kennung. Weitere Wiederholungen erhöhen das Vertrauen deshalb nicht. Historische Daten bleiben unverändert. Die Kennungen allein belegen weder unabhängige Urheberschaft noch Wahrheit.

## Aussagekraft der Prüfungen

Quellstand, Prüfsumme der Lockdatei, Laufzeitumgebung, Testdaten, Befehle sowie
Erfolge und Fehlschläge festhalten. Das Dashboard verwendet eine simulierte
Browserumgebung. Die [Gedächtnistests](../../artifacts/api-server/scripts/check-memory-offline.mjs)
spielen Migrationen in der eingebetteten Datenbank PGlite ein. Der
[Protokolltest](../../scripts/check-pglite-protocol.mjs) verwendet lokale
Clients und eine flüchtige Datenbank. Die API-Prüfung vergleicht Methoden
und Pfade statisch. Jede Prüfung beantwortet eine andere Frage.

Für eine unabhängige Prüfung die Ergebnisse in einer sauberen Kopie nachstellen,
die genaue Umgebung dokumentieren und Rechte, Wiederherstellung sowie
Datentrennung getrennt prüfen. Für Langzeitstabilität geordneten Neustart und
Absturz unterscheiden. Reale Laufzeit, Unterbrechungen, verlorenen Zustand,
doppelte Aktionen und den abschließenden Abgleich festhalten. Ausgangspunkt
ist die [interne Sicherheitsprüfung](SECURITY-REVIEW.md). Vertrauliche Hinweise
über [SECURITY.md](../../SECURITY.md) melden. Interne Tests allein belegen
weder eine unabhängige Prüfung noch die Verfügbarkeit des Dienstes.
