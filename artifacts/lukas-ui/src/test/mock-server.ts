// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { vi } from "vitest";

/*
 * A little server dummy for the pages that talk about api()`, each request is co-written; the answer
 * comes from a function that sees method, path and body. So a test checks not only what is on the
 * screen, but also what was actually sent.
 */
export type Ruf = { methode: string; pfad: string; body: unknown };
export type Antwort = { status?: number; body?: unknown } | undefined;

export function serverAttrappe(antwort: (r: Ruf) => Antwort | Promise<Antwort>): Ruf[] {
  const rufe: Ruf[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const ruf = {
      methode: init?.method ?? "GET",
      pfad: String(url).replace(/^.*\/api/, ""),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    rufe.push(ruf);
    const a = (await antwort(ruf)) ?? { body: {} };
    const status = a.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(a.body ?? {}), { status, headers: { "content-type": "application/json" } });
  });
  return rufe;
}
