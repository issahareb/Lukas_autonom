// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelRoutePolicyMessages as localizedCopy } from "../locales/de.js";
import { inferenceMode, EUROPE_API, loopbackEndpoint } from "./inference-mode.js";
import { parseStrictJson } from "../agent/strict-json.js";
// Only trusted application code assigns a category. User prompts cannot relax it.
export function checkRoute(route, category, base) {
    const raw = process.env.LUKAS_ROUTE_POLICY;
    const denied = () => new Error(localizedCopy.deniedCheckRouteModelPolicyRefusesRoute);
    const profile = inferenceMode();
    if (profile === "local") {
        if (route.provider !== "local" || !base || !loopbackEndpoint(base))
            throw denied();
    }
    else if (profile === "europe") {
        if (route.provider !== "local" || base !== EUROPE_API)
            throw denied();
    }
    else if (profile === "restricted") {
        if (raw === undefined)
            throw denied();
    }
    else if (profile !== "global")
        throw denied();
    if (raw === undefined)
        return;
    const parsed = parseStrictJson(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw denied();
    const rules = parsed;
    if (profile === "restricted" && (category === "*" || !Object.hasOwn(rules, category)))
        throw denied();
    const entries = Object.hasOwn(rules, category) ? rules[category] : rules["*"];
    if (!Array.isArray(entries) || !entries.every(item => typeof item === "string" || (Array.isArray(item) && item.length === 2 && item.every(v => typeof v === "string"))))
        throw denied();
    // "local" is also used for remote compatible APIs. Pin their exact endpoint.
    const key = route.provider + ":" + route.model;
    if (route.provider !== "local") {
        if (!entries.includes(key))
            throw denied();
        return;
    }
    if (!base)
        throw denied();
    const url = new URL(base);
    if (url.username || url.password || url.search || url.hash ||
        (url.protocol !== "https:" && !(url.protocol === "http:" &&
            ["127.0.0.1", "[::1]"].includes(url.hostname))))
        throw denied();
    if (!entries.some(item => Array.isArray(item) && item[0] === key && item[1] === url.href))
        throw denied();
}
