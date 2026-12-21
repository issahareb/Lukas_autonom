// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { vi } from "vitest";

/*
 * A little server dummy for the pages that talk about api()`, each request is co-written; the answer
 * comes from a function that sees method, path and body. So a test checks not only what is on the
 * screen, but also what was actually sent.
 */
export type Call = { methode: string; pfad: string; body: unknown };
export type Answer = { status?: number; body?: unknown } | undefined;

export function serverMock(answer: (r: Call) => Answer | Promise<Answer>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const call = {
      methode: init?.method ?? "GET",
      pfad: String(url).replace(/^.*\/api/, ""),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const a = (await answer(call)) ?? { body: {} };
    const status = a.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(a.body ?? {}), { status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

// Preserve the existing module API for consumers.
export type { Call as Ruf };
export type { Answer as Antwort };
export { serverMock as serverAttrappe };
