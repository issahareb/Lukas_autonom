// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import pino from "pino";
const isProduction = process.env.NODE_ENV === "production";
// Driver errors can carry a full database client, a request configuration,
// user values and nested causes. Use a short diagnostic allowlist even when
// the logger would otherwise promote Error.message to the main log line.
const knownCodes = new Set([
    "ABORT_ERR",
    "ERR_CANCELED",
    "EACCES",
    "ENOENT",
    "EPIPE",
    "EADDRINUSE",
    "ECONNRESET",
    "ECONNREFUSED",
    "ETIMEDOUT",
    "ENOTFOUND",
    "EAI_AGAIN",
    "ENETUNREACH",
    "ERR_TLS_CERT_ALTNAME_INVALID",
    "CERT_HAS_EXPIRED",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
]);
const types = new Set([
    "Error",
    "TypeError",
    "RangeError",
    "ReferenceError",
    "SyntaxError",
    "URIError",
    "TimeoutError",
    "AbortError",
    "AggregateError",
    "DatabaseError",
    "ZodError",
]);
function field(value, key) {
    // Avoid running SDK getters while handling a failure.
    try {
        return Object.getOwnPropertyDescriptor(value, key)?.value;
    }
    catch {
        return undefined;
    }
}
function summary(value) {
    const out = { type: "Error" };
    for (let depth = 0; depth < 4 && value && typeof value === "object"; depth++) {
        const name = field(value, "name") ??
            field(value, "type") ??
            (value instanceof TypeError
                ? "TypeError"
                : value instanceof RangeError
                    ? "RangeError"
                    : value instanceof SyntaxError
                        ? "SyntaxError"
                        : value instanceof ReferenceError
                            ? "ReferenceError"
                            : undefined);
        if (out.type === "Error" && typeof name === "string" && types.has(name))
            out.type = name;
        const code = field(value, "code");
        if (typeof code === "string" && code.length <= 32) {
            // Preserve SQLSTATE, not SQL text, arguments, or provider-defined messages.
            if (/^(?:[0-9][0-9A-Z]|P0|HV|XX|F0)[0-9A-Z]{3}$/.test(code)) {
                out.code ??= code;
                out.type = "DatabaseError";
            }
            else if (knownCodes.has(code))
                out.code ??= code;
        }
        const status = field(value, "status") ?? field(value, "statusCode");
        if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599)
            out.status ??= status;
        value = field(value, "cause");
    }
    return out;
}
// Child bindings are serialized when the child is constructed, before logMethod.
function serializeFailure(value) {
    return value == null || typeof value === "boolean" ? value : summary(value);
}
function safeEvent(event) {
    if (!event || typeof event !== "object")
        return event;
    if (event instanceof Error)
        return { err: summary(event) };
    let copy;
    for (const key of ["err", "error", "cause"]) {
        if (!Object.hasOwn(event, key))
            continue;
        const value = field(event, key);
        if (value === null || typeof value === "boolean")
            continue;
        if (!copy) {
            // Copy own data fields only, leaving the original error available to the caller.
            copy = {};
            for (const name of Object.keys(event)) {
                if (name !== "toJSON" && name !== "__proto__")
                    copy[name] = field(event, name);
            }
        }
        copy[key] = summary(value);
    }
    return copy ?? event;
}
export const logger = pino({
    serializers: { err: serializeFailure, error: serializeFailure, cause: serializeFailure },
    hooks: {
        logMethod(args, method) {
            args[0] = safeEvent(args[0]);
            for (let i = 1; i < args.length; i++) {
                const part = args[i];
                if (part instanceof Error)
                    args[i] = summary(part);
            }
            method.apply(this, args);
        },
    },
    level: process.env.LOG_LEVEL ?? "info",
    redact: ["req.headers.authorization", "req.headers.cookie", "res.headers['set-cookie']"],
    ...(isProduction
        ? {}
        : {
            transport: {
                target: "pino-pretty",
                options: { colorize: true },
            },
        }),
});
