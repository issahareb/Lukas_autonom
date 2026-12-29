// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
export const EUROPE_API = "https://eu.openrouter.ai/api/v1";
// Server configuration only. Keep the existing restricted policy independent of model choices.
export function inferenceMode() {
    switch (process.env.LUKAS_MODEL_PRIVACY?.trim().toLowerCase() ?? "standard") {
        case "standard":
        case "global": return "global";
        case "europe": return "europe";
        case "loopback":
        case "local": return "local";
        case "restricted": return "restricted";
        default: return "invalid";
    }
}
export function loopbackEndpoint(base) {
    try {
        const url = new URL(base);
        return ["http:", "https:"].includes(url.protocol) &&
            ["127.0.0.1", "[::1]"].includes(url.hostname) &&
            !url.username && !url.password && !url.search && !url.hash && !/[?#]/.test(base);
    }
    catch {
        return false;
    }
}
