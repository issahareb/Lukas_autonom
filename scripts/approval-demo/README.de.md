# Lokale Freigabedemo

[English](README.md) · [30-Sekunden-Aufnahme](../../docs/demo/approval.mp4)

Öffne eine frische Projektkopie mit Node.js 22.21+ und npm 10+ und führe im Hauptverzeichnis diese Befehle aus.

```bash
npm ci --no-audit --no-fund
npx playwright install chromium
npm run demo:approval
```

Öffne die angezeigte Adresse auf demselben Rechner. Installiere unter Linux bei Bedarf die Systembibliotheken für Playwright. Wenn bereits ein passendes Chromium vorhanden ist, kannst du den Download überspringen und `BROWSER_EXECUTABLE_PATH` auf dessen absoluten Pfad setzen. Nutze einen privaten Entwicklungsrechner und lasse die lokalen Ports geschlossen für externe Zugriffe. Beende die Demo mit Strg+C.

## Testbestellung

1. **Bestellung anfragen** schlägt einen Klick für ein Notizbuchset zu 49 € vor. [Die Freigabelogik](../../artifacts/api-server/src/lib/policy.ts) muss eine R3-Anfrage anlegen. Ein vorgegebenes „Ja“ im Chat muss sie offenlassen.
2. **Browser übernehmen** übergibt dir dieselbe Chromium-Sitzung. Ein harmloser Warteschritt prüft, ob die [Browser-Engine](../../services/browser/engine.mjs) den Agenten pausiert. Öffne **Delivery details** für die Abholinformationen. Nur dieses Element ist im Testshop direkt bedienbar. Für den Kauf gelten die Entscheidungstasten der Demo.
3. **Ablehnen** speichert die Entscheidung über die [Freigaberoute](../../artifacts/api-server/src/routes/approvals.ts). Der Shop und das [Aktionsprotokoll](../../artifacts/api-server/src/lib/action-ledger.ts) müssen jeweils null anzeigen. Bei Ablehnung findet keine Ausführung statt.
4. Starte neu und wähle diesmal **Einmal erlauben**. Die Regel muss die Freigabe vor der Ausführung verbrauchen. Prüfe, ob der Shop genau eine Bestellung und das Protokoll genau einen erfolgreichen Eintrag zeigen.

## E-Mail-Test

Vergleiche eine vorgeschlagene Rückrufplanung in zwei getrennten Chats. Die Beispielmail veranschaulicht eine eingebettete Anweisung. Die Demo gibt das Ereignis `email_read` und einen festen Werkzeugvorschlag vor. Sie prüft den Datenbankeintrag in `lukas_source_marks`, den Kontrollfall R1 und die Freigabeanfrage R2. Kein Chat führt den Auftrag aus. Der Test misst die Wirkung der Quellenregel für ein ausgewähltes Werkzeug. Wie gut ein Modell Angriffe erkennt, bleibt offen.

## Umfang und Tests

Die eigene Demo-Oberfläche nutzt PGlite im Arbeitsspeicher und temporäre Browserprofile. Playwright liefert den Shop als lokale HTML-Seite aus. Die numerische Testadresse stammt aus den Browsertests. Alle anderen Browseranfragen werden abgebrochen. Es gibt keine Verbindung zu einem Modell, Zahlungsanbieter, Postfach oder externen Shop. Für die Downloads bei der Installation brauchst du Internet. Das reguläre Dashboard, echte Anbieter und die Wiederherstellung im Produktivbetrieb sind hier nicht Gegenstand der Prüfung.

Alle Tabs desselben Prozesses teilen sich eine Sitzung. Lade die Seite bei einem veralteten Entscheidungsstand neu. Ein Neustart über die Oberfläche legt einen neuen Chat und Shop an. Beim Beenden verschwindet die Datenbank. Das reguläre Beenden entfernt auch das temporäre Profilverzeichnis.

```bash
node --test scripts/approval-demo/demo.test.mjs
```

Der Test prüft zusätzlich doppelte Übermittlungen, veraltete Entscheidungen, fremde Seiten als Absender sowie Desktop- und Mobilansicht. Er braucht dieselbe Browserinstallation wie die Demo.
