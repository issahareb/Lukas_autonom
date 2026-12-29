// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelEscalationMessages as localizedCopy } from "../locales/de.js";
import { localBaseUrl, providerAvailable } from "./model-router.js";
import { checkRoute } from "./route-policy.js";
import { tier, version } from "./auto-selection.js";
/*
 * Escalation to the strongest model, on unless the operator turns it off in the dashboard. The automatic choice never takes a premium model
 * (Astra, Fable, Ultra, Deep Think ...): they cost many times over. The normal model does not manage
 * some tasks though: it fails round after round on the same tools, breaks off unfinished or rotates
 * in circles for a long time. Then Lukas switches to the strongest model by itself, only for the rest
 * of this move; the next one starts again with the normal model. The change is visible in the
 * workflow. PROVIDER: the provider of the normal model comes first. If it has nothing stronger, the
 * next connected provider takes over. LUKAS_MODEL_PRIVACY and LUKAS_ROUTE_POLICY still decide which
 * providers may receive data; a refused route is never chosen. PROTOCOL: Each change is recorded with
 * time, reason, old and new model (last 100, visible in the dashboard). The same escalation in
 * successive rounds counts once.
 */
let candidates = {};
let allowed = true;
/** Only a deliberate "false" turns it off. */
export function setEscalationAllowed(value) {
    allowed = value !== false;
}
const LOG_MAX = 100;
const SAME_WINDOW_MS = 10 * 60_000;
let log = [];
let observer = null;
/** Last model change, latest first. */
export function modelSwitchLog() {
    return [...log].reverse();
}
/** Additional report to the outside (e.g. to the server log). */
export function atModelSwitch(f) {
    observer = f;
}
export function emptyModelSwitchLog() {
    log = [];
}
function logForAgent(sourceValue, after, reasonValue, nowValue = Date.now()) {
    const v = `${sourceValue.provider}:${sourceValue.model}`, z = `${after.provider}:${after.model}`;
    const last = log[log.length - 1];
    if (last && last.von === v && last.nach === z && nowValue - Date.parse(last.zeit) < SAME_WINDOW_MS)
        return;
    const w = { zeit: new Date(nowValue).toISOString(), von: v, nach: z, grund: reasonValue, anbieterGewechselt: sourceValue.provider !== after.provider };
    log.push(w);
    if (log.length > LOG_MAX)
        log = log.slice(-LOG_MAX);
    try {
        observer?.(w);
    }
    catch { /* Melden darf die Antwort nie aufhalten */ }
}
const NOT_CHAT = /(embed|tts|whisper|transcribe|audio|realtime|dall-e|image|imagen|moderation|search|deep-research|live|computer-use|robotics|guard|rerank|ocr|instruct|aqa|veo|lyria)/i;
const UNSTABLE = /(preview|exp|experimental|beta|alpha)/i;
function latest(ids) {
    const comparison = (a, b) => {
        const va = version(a), vb = version(b);
        for (let i = 0; i < Math.max(va.length, vb.length); i++) {
            const d = (vb[i] ?? 0) - (va[i] ?? 0);
            if (d)
                return d;
        }
        return a.length - b.length;
    };
    const stable = ids.filter((m) => !UNSTABLE.test(m));
    return (stable.length ? stable : ids).sort(comparison)[0];
}
/** The strongest model per connected provider: Premium, otherwise the latest big one. */
export function premiumCandidates(catalog) {
    const out = {};
    for (const a of catalog) {
        if (!a.verbunden)
            continue;
        const ids = a.modelle.map((m) => m.id).filter((m) => m && !NOT_CHAT.test(m.split("/").pop()));
        const premium = latest(ids.filter((m) => tier(m) === "premium"));
        const gross = latest(ids.filter((m) => tier(m) === "gross"));
        const choice = premium ?? gross;
        if (choice)
            out[a.id] = `${a.id}:${choice}`;
    }
    return out;
}
export function setPremiumCandidates(k) {
    candidates = Object.freeze({ ...k });
}
export function premiumCandidatesNow() {
    return candidates;
}
export const ESCALATION_FROM_FAILED_ROUNDS = 2;
export const ESCALATION_FROM_ROUND = 25;
/** Why escalate – or zero, if the task is not (yet) difficult. */
export function escalationReason(s) {
    if ((s.fehlrunden ?? 0) >= ESCALATION_FROM_FAILED_ROUNDS)
        return `${s.fehlrunden} Runden in Folge gescheitert`;
    if ((s.weiterHinweise ?? 0) >= 1)
        return localizedCopy.escalationReasonAnswerWasUnfinished;
    if ((s.runde ?? 0) >= ESCALATION_FROM_ROUND)
        return localizedCopy.escalationReasonAlreadyRoundsWithoutCompletion(`${s.runde}`);
    return null;
}
/** Connected and allowed by the operator's privacy rules for this kind of data. */
function permitted(route, category) {
    if (!providerAvailable(route.provider))
        return false;
    try {
        checkRoute(route, category, route.provider === "local" ? localBaseUrl() : undefined);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Strongest permitted route for a hard-looking task. The own provider comes first (same tool format,
 * same cache), then the other connected ones. null: turned off, no reason, already premium or nothing stronger.
 */
export function escalatedRoute(route, s, category = "sonstige") {
    if (!allowed)
        return null;
    const reasonValue = escalationReason(s);
    if (!reasonValue)
        return null;
    const now = tier(route.model);
    if (now === "premium")
        return null;
    const specs = [candidates[route.provider], ...Object.entries(candidates).filter(([id]) => id !== route.provider).map(([, spec]) => spec)];
    for (const spec of specs) {
        if (!spec)
            continue;
        const i = spec.indexOf(":");
        const provider = spec.slice(0, i);
        const model = spec.slice(i + 1);
        if (provider === route.provider && model === route.model)
            continue;
        // Another provider only for a real step up, never sideways.
        if (provider !== route.provider && now === "gross" && tier(model) !== "premium")
            continue;
        const newValue = { provider, model, profile: route.profile, reason: `Eskalation (${reasonValue})` };
        if (!permitted(newValue, category))
            continue;
        logForAgent(route, newValue, reasonValue);
        return newValue;
    }
    return null;
}
// Preserve the existing module API for consumers.
export { setEscalationAllowed as setzeEskalationErlaubt };
export { modelSwitchLog as modellWechselProtokoll };
export { atModelSwitch as beiModellWechsel };
export { emptyModelSwitchLog as leereModellWechselProtokoll };
export { premiumCandidates as premiumKandidaten };
export { setPremiumCandidates as setzePremiumKandidaten };
export { premiumCandidatesNow as premiumKandidatenJetzt };
export { ESCALATION_FROM_FAILED_ROUNDS as ESKALATION_AB_FEHLRUNDEN };
export { ESCALATION_FROM_ROUND as ESKALATION_AB_RUNDE };
export { escalationReason as eskalationsGrund };
export { escalatedRoute as eskalierteRoute };
