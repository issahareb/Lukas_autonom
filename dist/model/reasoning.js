export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export function isEffort(value) {
    return typeof value === "string" && EFFORTS.includes(value);
}
const upTo = (last, first = "low") => EFFORTS.slice(EFFORTS.indexOf(first), EFFORTS.indexOf(last) + 1);
function byName(provider, model) {
    const name = model.toLowerCase();
    if (provider === "openai") {
        if (/^o[134](?:-mini)?(?:-\d|$)/.test(name) && !name.startsWith("o1-mini"))
            return upTo("high");
        const version = /^gpt-(\d+)(?:\.(\d+))?(?:-|$)/.exec(name);
        if (!version || /chat|audio|image|realtime|search|cyber/.test(name))
            return [];
        const [major, minor] = [Number(version[1]), Number(version[2] ?? 0)];
        if (major < 5)
            return [];
        if (major > 5 || minor >= 6)
            return upTo("max");
        const pro = /-pro(?:-|$)/.test(name);
        if (minor >= 2)
            return upTo("xhigh", pro ? "medium" : "low");
        if (pro)
            return ["high"];
        return upTo(name.includes("codex-max") ? "xhigh" : "high");
    }
    if (provider === "google") {
        if (!/^gemini-/.test(name) || /image|banana|omni|live|tts/.test(name) || /^gemini-[12]\.0/.test(name) || /^gemini-1/.test(name))
            return [];
        return upTo(/^gemini-(?:helium|4-(?:neon|hydrogen))/.test(name) ? "xhigh" : "high");
    }
    return [];
}
let published = new Map();
/** Replaces what is known about one provider. An empty list keeps the last known state. */
export function setReasoningLevels(provider, entries) {
    if (!entries.length)
        return;
    const next = new Map([...published].filter(([spec]) => !spec.startsWith(provider + ":")));
    for (const [model, levels] of entries)
        next.set(`${provider}:${model}`, levels);
    published = next;
}
export function reasoningLevels(route) {
    return published.get(`${route.provider}:${route.model}`) ?? { efforts: byName(route.provider, route.model) };
}
/** Anthropic: GET /v1/models reports each level under capabilities. */
export function levelsFromAnthropic(capabilities) {
    const effort = capabilities?.effort;
    return {
        efforts: effort?.supported ? EFFORTS.filter(level => effort[level]?.supported === true) : [],
        adaptive: capabilities?.thinking?.types?.adaptive?.supported === true,
    };
}
/** OpenRouter: null means every level is accepted, a missing list means there is nothing to choose. */
export function levelsFromOpenRouter(reasoning) {
    if (!reasoning || !("supported_efforts" in reasoning))
        return { efforts: [] };
    const listed = reasoning.supported_efforts;
    if (listed === null)
        return { efforts: [...EFFORTS] };
    return { efforts: Array.isArray(listed) ? EFFORTS.filter(level => listed.includes(level)) : [] };
}
/** The wanted level, or the closest one below it that the model accepts. */
export function fitEffort(wanted, available) {
    if (!isEffort(wanted) || !available.length)
        return undefined;
    const index = EFFORTS.indexOf(wanted);
    return [...available].reverse().find(level => EFFORTS.indexOf(level) <= index) ?? available[0];
}
const BY_TASK = {
    fast: "low", general: "medium", vision: "medium", long_context: "medium", reasoning: "high", code: "high",
};
/** Automatic: the task decides, and repeated failures raise it. */
export function effortForTask(profile, failedRounds = 0) {
    return failedRounds >= 2 ? "high" : BY_TASK[profile];
}
