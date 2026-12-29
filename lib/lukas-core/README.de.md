# L.U.K.A.S.-Kern (`@workspace/lukas-core`)

[English](README.en.md) · [Glossar](../../docs/GLOSSARY.md)

## Eigenständige Nutzung

Der eigene Code in diesem Ordner steht unter [Apache-2.0](LICENSE).
[Hinweise](NOTICE) und Lizenzen der Abhängigkeiten beachten.
Nach `npm ci` im Hauptverzeichnis erzeugt `npm run pack:core` ein
[eigenständiges Paket](PORTABLE.md) in `dist/`. Es enthält keine AGPL-Adapter.
Der vollständige Workspace nutzt zusätzlich die AGPL-Pakete
`@workspace/db` und `@workspace/integrations-openai-ai`.

Der gemeinsame Kern, auf dem beide Produkte aufbauen: der persönliche Lukas
(`artifacts/api-server`) und Lukas Enterprise. Wird der Kern klüger,
sparsamer oder selbstständiger, profitieren beide im selben Commit.

## Was hier liegt

| Bereich | Dateien | Inhalt |
|---|---|---|
| Modell | `modell/model-client.ts`, `model-router.ts` | Aufruf aller Anbieter (OpenAI, Anthropic, Google, lokal/OpenRouter), Profile, Ersatzmodelle, Kundenschlüssel (`providerKey`), strikte Anbietertrennung (`allowFallback: false`) |
| Kontext | `modell/context-window.ts`, `compact.ts`, `result-store.ts`, `cache-marker.ts` | Kontextfenster, Verdichtung alter Werkzeugergebnisse, Cache-Präfix |
| Verbrauch | `verbrauch/job.ts`, `methodology.ts`, `source.ts` | Messung pro Auftrag und Aufruf, gemessen vs. nicht gemessen |
| Anschlüsse | `hooks.ts` | Produktabhängiges, z. B. das dauerhafte Tagesbudget |
| Protokoll | `logger.ts` | ein gemeinsamer Logger |

## Regeln

1. **Der Kern kennt kein Produkt.** Kein Import aus `artifacts/` oder
   `services/`, kein relativer Pfad aus dem Kern hinaus. Was ein Produkt
   anders macht, hängt es über `hooks.ts` ein. `scripts/check-core.mjs`
   prüft das in jeder CI.
2. **Produkte importieren den Kern, nicht einander.** Der persönliche Lukas
   hat an den alten Pfaden (`src/lib/ai/model-client.ts` usw.) dünne
   Weiterleitungen; neuer Code importiert `@workspace/lukas-core/...`.
3. **Eine Änderung am Kern muss beide Produkte grün lassen.** Die Prüfkette
   des persönlichen Lukas läuft vollständig; Enterprise kommt mit Schritt 2
   des Kernplans dazu.

## Kernplan

1. Modellschicht in den Kern, Enterprise-Erweiterungen eingearbeitet (dieser Stand).
2. Enterprise als eigener Dienst nach main, nur gegen den Kern gebaut.
3. Gedächtnissuche und Skills in den Kern (Speicher als Anschluss pro Produkt).
4. Agentenschleife in den Kern (Abschluss-Prüfung, Schleifenbremse, Budget).
