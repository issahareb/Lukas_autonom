# L.U.K.A.S.-Kern (`@workspace/lukas-core`)

[English](README.en.md) · [Glossar](../../docs/GLOSSARY.md)

Der gemeinsame Kern, auf dem beide Produkte aufbauen: der persönliche Lukas
(`artifacts/api-server`) und Lukas Enterprise. Wird der Kern klüger,
sparsamer oder selbstständiger, profitieren beide im selben Commit.

## Was hier liegt

| Bereich | Dateien | Inhalt |
|---|---|---|
| Modell | `modell/model-client.ts`, `model-router.ts` | Aufruf aller Anbieter (OpenAI, Anthropic, Google, lokal/OpenRouter), Profile, Ersatzmodelle, Kundenschlüssel (`providerKey`), strikte Anbietertrennung (`allowFallback: false`) |
| Kontext | `modell/context-window.ts`, `verdichten.ts`, `ergebnis-ablage.ts`, `cache-marke.ts` | Kontextfenster, Verdichtung alter Werkzeugergebnisse, Cache-Präfix |
| Verbrauch | `verbrauch/auftrag.ts`, `methodik.ts`, `quelle.ts` | Messung pro Auftrag und Aufruf, gemessen vs. nicht gemessen |
| Anschlüsse | `haken.ts` | Produktabhängiges, z. B. das dauerhafte Tagesbudget |
| Protokoll | `logger.ts` | ein gemeinsamer Logger |

## Regeln

1. **Der Kern kennt kein Produkt.** Kein Import aus `artifacts/` oder
   `services/`, kein relativer Pfad aus dem Kern hinaus. Was ein Produkt
   anders macht, hängt es über `haken.ts` ein. `scripts/check-kern.mjs`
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
