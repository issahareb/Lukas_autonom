// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { createHmac, randomBytes } from "node:crypto";

// Only deterministic analysis of already authorized bytes. Never cache a
// permission, a live lookup, an answer, a token, a filename or a source body.
const secret = randomBytes(32);
export function analysisCache<T>(max = 128, ttl = 300_000) {
  const values = new Map<string,{until:number; value:T}>();
  return (scope: string, content: string, compute: () => T, now = Date.now()): T => {
    if (!scope || !content || content.length > 1_000_000) return compute();
    const id = createHmac("sha256",secret).update(JSON.stringify([scope,content])).digest("hex");
    const previous = values.get(id);
    if (previous && previous.until > now) return structuredClone(previous.value);
    const value = compute();
    values.delete(id);
    if (values.size >= max) values.delete(values.keys().next().value!);
    values.set(id,{until:now+ttl,value:structuredClone(value)});
    return value;
  };
}
