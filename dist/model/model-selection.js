// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * Who runs Lukas decides for himself which AI he uses: OpenAI, Anthropic, Google, OpenRouter or a
 * separate endpoint. The API keys are located as environment variables in the hoster (Railway, VPS);
 * which model takes over which task, the operator chooses in the dashboard. It is stored in the
 * database (lukas_profil.model choice); the API server loads it here at start and after each change,
 * keeping the router synchronous and without database access. Profile environment variable
 * (LUKAS_MODEL_<PROFIL>) — for hosters who want to hardwire this. 2. Dashboard: Model for this task.
 * 3. Dashboard: Main model. 4. Environment variable LUKAS_CORE_MODel (old way). 5. Automatic: latest
 * matching model from the connected provider's live catalogue (auto-selection.ts).
 */
export const CHOICE_SLOTS = ["haupt", "fast", "general", "reasoning", "code", "vision", "long_context", "voice"];
const SPEC = /^(openai|anthropic|google|local):[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
/** Checks a model specification "provider:modell-id". Empty means "not selected". */
export function isModelSpec(spec) {
    return typeof spec === "string" && SPEC.test(spec.trim());
}
/** Only known places with gullible indication; everything else falls silently away. */
export function cleanModelChoice(raw) {
    const choice = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return choice;
    for (const slot of CHOICE_SLOTS) {
        const value = raw[slot];
        if (isModelSpec(value))
            choice[slot] = value.trim();
    }
    return choice;
}
let current = {};
export function setModelChoice(choice) {
    current = Object.freeze(cleanModelChoice(choice));
}
export function modelChoiceNow() {
    return current;
}
// Preserve the existing module API for consumers.
export { CHOICE_SLOTS as WAHL_PLAETZE };
export { isModelSpec as istModellSpec };
export { cleanModelChoice as bereinigeModellWahl };
export { setModelChoice as setzeModellWahl };
export { modelChoiceNow as modellWahlJetzt };
