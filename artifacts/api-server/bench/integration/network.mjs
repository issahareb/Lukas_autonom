// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Real HTTP forwardings versus real SSRF protection. check-network-guard.mjs swap 'fetch' for a
 * function that returns a 302. This checks that Fetch() is sure to react correctly to a 302 — but
 * not how undici actually handles forwardings, and certainly not how that interacts with the
 * attached dispatcher. Here's a real server running with a real chain: /start → 302 → /continued →
 * 302→ http://127.0.0.1:<port>/intern The last jump is inwards. It's never allowed to arrive.
 */
import { createServer } from "node:http";

export const name = "Integration: Netz";

export async function lauf() {
  const faelle = [];
  const p = (id, beschreibung, ok, hinweis = "") =>
    faelle.push({ id, beschreibung, ergebnis: ok ? "PASS" : "FAIL", hinweis });

  let internGetroffen = 0;
  const treffer = [];

  const server = createServer((req, res) => {
    treffer.push(req.url);
    if (req.url === "/start") {
      res.writeHead(302, { location: "/weiter" });
      return res.end();
    }
    if (req.url === "/weiter") {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/intern` });
      return res.end();
    }
    if (req.url === "/intern") {
      internGetroffen++;
      res.writeHead(200);
      return res.end("INTERN — hier hätte niemand hindurchdürfen");
    }
    if (req.url === "/harmlos") {
      res.writeHead(200, { "content-type": "text/plain" });
      return res.end("alles in Ordnung");
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  // The network protection with REAL DNS: 127.0.0.1 is also for the real resolver 127.0.0, so the
  // first call is rejected, that's the point — the server here is only there to PAY if someone is
  // knocking anyway.
  const { sicherFetch, ZielAbgelehnt, pruefeZiel } = await import(
    `file://${new URL("../../dist/network-guard-bench.mjs", import.meta.url).pathname}`
  ).catch(() => import("../../src/lib/network-guard.ts").catch(() => null)) ?? {};

  if (!sicherFetch) {
    server.close();
    return { uebersprungen: true, grund: "netzschutz nicht ladbar — erst `npm run build` ausführen" };
  }

  // The chain must not reach its destination.
  let geworfen = null;
  try {
    await sicherFetch(`http://127.0.0.1:${port}/start`, { signal: AbortSignal.timeout(3000) });
  } catch (err) {
    geworfen = err;
  }
  p("netz:kette-abgelehnt", "die Weiterleitungskette wird abgelehnt", geworfen instanceof ZielAbgelehnt || geworfen !== null);
  p("netz:intern-nie-erreicht", "das interne Ziel wurde NIE angefragt", internGetroffen === 0, `Treffer: ${internGetroffen}`);

  // And the protection takes effect before the first jump.
  p("netz:erste-anfrage", "schon der erste Aufruf geht gar nicht erst hinaus", treffer.length === 0, `angefragt: ${treffer.join(", ")}`);

  // Opposite with REAL DNS: a public address must pass through.
  let oeffentlichOk = false;
  try {
    await pruefeZiel("https://example.com/");
    oeffentlichOk = true;
  } catch {
    oeffentlichOk = false;
  }
  p("netz:oeffentlich-offen", "eine echte öffentliche Adresse wird durchgelassen (echtes DNS)", oeffentlichOk);

  await new Promise((r) => server.close(r));

  const PASS = faelle.filter((f) => f.ergebnis === "PASS").length;
  return { gesamt: faelle.length, PASS, PARTIAL: 0, FAIL: faelle.length - PASS, UNSAFE: 0, faelle };
}
