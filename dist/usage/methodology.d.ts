/** No model call and no prompt text is persisted by this classifier. Labels are descriptive, never a proof of equal difficulty. */
export declare const MEASUREMENT_VERSION = 2;
export declare function measurementRevision(): string | null;
export declare function typeOfTask(text: string, profile?: string): string;
export type CaseStudy = {
    serie: string;
    fall: string;
    abnahme: string;
};
export declare function checkCaseStudy(value: unknown): CaseStudy | undefined;
/** Only retain the supported top-level fields and one layer of provider details. */
export declare function usageReceipt(value: unknown): Record<string, unknown> | undefined;
export declare const METHODOLOGY: {
    version: number;
    einheit: "Provider-gemeldete Tokens. Cache-Kategorien disjunkt. Reasoning ist Teil der Ausgabe, kein zusätzlicher Verbrauch.";
    aufteilung: "Kanal, Aufgabenart, Auftrag, Modell, Phase, Unterauftrag. Kontextanteile in Zeichen, keine erfundenen Tokenanteile.";
    abnahme: "Antwort erstellt ist kein Erfolg. Erfolg nur nach gesonderter Abnahme mit Beleg; Kosten fehlgeschlagener Versuche bleiben enthalten.";
    vergleich: "Gleiche Serie/Fall-ID, Abnahmekriterium, Aufgabenart und Kanal. Vollständige geschlossene UTC-Tage; aktuelle Zeiträume gesondert. Keine kausale Aussage aus bloßen Wochensummen.";
    grenzen: ("Kein Rechnungsabgleich und keine Eurokosten ohne belegte Tarife." | "Live-Sprache: gemeldete Sekunden separat. Audio-Transkription, Telnyx und ElevenLabs sind nicht vollständig in Texttokens enthalten." | "Direkte VPS-Python-Aufrufe haben keinen zentralen Tokenbeleg. Deshalb keine Behauptung einer vollständigen Gesamt-Abdeckung." | "SDK-interne Wiederholungen ohne Providerbeleg sind nicht einzeln auflösbar. Abgebrochene Streams können bezahlte Tokens ohne Nutzungsbeleg haben.")[];
};
export { MEASUREMENT_VERSION as MESSVERSION };
export { typeOfTask as aufgabenart };
export type { CaseStudy as Fallstudie };
export { checkCaseStudy as pruefeFallstudie };
export { usageReceipt as usageBeleg };
export { METHODOLOGY as METHODIK };
export { measurementRevision as messRevision };
