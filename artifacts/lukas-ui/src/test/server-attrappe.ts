// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { vi } from "vitest";

/*
 * Eine kleine Server-Attrappe fuer die Seiten, die ueber `api()` sprechen.
 * Jede Anfrage wird mitgeschrieben; die Antwort kommt aus einer Funktion,
 * die Methode, Pfad und Body sieht. So prueft ein Test nicht nur, was auf
 * dem Bildschirm steht, sondern auch, was tatsaechlich verschickt wurde.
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
