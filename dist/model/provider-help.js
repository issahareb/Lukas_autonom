// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
// Only fixed messages cross the API boundary. Provider bodies may echo prompts or credentials.
const hints = {
    billing: "Der Anbieter meldet zu wenig API-Guthaben oder ein erreichtes Ausgabenlimit. Prüfe im richtigen Projekt die Abrechnung. Lade Guthaben auf oder lass das Limit anpassen. Bei verwaltetem Zugang hilft dein Admin.",
    quota: "Das API-Kontingent ist ausgeschöpft. Prüfe Guthaben und Nutzungslimits im Anbieterprojekt. Warte auf die Erneuerung oder lass das Limit anpassen.",
    key: "Der Anbieter lehnt den Schlüssel ab. Prüfe Anbieter und Projekt. Erstelle bei Bedarf einen neuen API-Schlüssel und ersetze den bisherigen.",
    permission: "Der API-Zugriff ist gesperrt. Prüfe die Projektrolle, die Modellfreigabe und die Berechtigungen des Schlüssels.",
    rate: "Das Anfragelimit ist erreicht. Warte kurz und versuche es erneut. Prüfe bei Wiederholung die Anfragelimits deines Projekts.",
    model: "Modell oder API-Adresse nicht gefunden. Prüfe die Adresse, aktualisiere die Modellliste und wähle ein verfügbares Modell.",
    unavailable: "Der Modelldienst ist gerade nicht erreichbar. Prüfe die Verbindung und versuche es später erneut. Bei lokalen Modellen muss der Server laufen.",
    empty: "Keine Modelle gefunden. Lade lokal ein Modell oder prüfe die Modellfreigabe im Anbieterprojekt. Suche anschließend erneut.",
    invalid: "Der Anbieter konnte die Anfrage nicht verarbeiten. Prüfe API-Adresse, Modell und Einstellungen.",
};
export function providerHelp(error) {
    if (!error || typeof error !== "object")
        return;
    const e = error;
    const message = String(e.message ?? "").slice(0, 2048);
    const marker = /^(?:Anthropic|Gemini|Lokales Modell) (\d{3}):/.exec(message);
    const status = e.status ?? Number(marker?.[1]);
    const detail = [e.code, e.type, message].join(" ");
    if (status === 402 || /billing_hard_limit_reached|insufficient[_ ](?:credits?|balance|funds)|credit balance is too low|out of credits|more credits/i.test(detail))
        return hints.billing;
    if (/insufficient_quota|exceeded your current quota|quota_exceeded/i.test(detail))
        return hints.quota;
    if (status === 401 || /invalid_api_key|authentication_error/i.test(detail))
        return hints.key;
    if (status === 403 || /permission_denied|permission_error/i.test(detail))
        return hints.permission;
    if (status === 429 || /rate_limit_exceeded|rate_limit_error/.test(detail))
        return hints.rate;
    if (status === 404 || /model_not_found/.test(detail))
        return hints.model;
    if (status >= 500 || e.name === "TimeoutError" || /^(fetch failed|Connection error\.|Request timed out\.)$/i.test(message))
        return hints.unavailable;
    if (e.code === "empty_catalog")
        return hints.empty;
    if (status >= 400 && status < 500)
        return hints.invalid;
    return undefined;
}
