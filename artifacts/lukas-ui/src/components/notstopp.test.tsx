// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Der Not-Stopp muss von der Startseite aus wirklich ankommen: richtiger
 * Pfad, richtiges Verb, aktiv/aus im Body. Und aktiv muss er unuebersehbar sein.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Notstopp } from "./notstopp";

type Ruf = { url: string; init?: RequestInit };
function server(stand: object, unklar: object[] = []): Ruf[] {
  const rufe: Ruf[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    rufe.push({ url, init });
    if (url.endsWith("/notstopp") && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ aktiv: body.aktiv, grund: body.grund, geaendertAt: null, startsperre: null }), { status: 200 });
    }
    if (url.includes("/aktionen/") && init?.method === "POST") return new Response("{}", { status: 200 });
    if (url.includes("/aktionen")) return new Response(JSON.stringify(unklar), { status: 200 });
    return new Response(JSON.stringify(stand), { status: 200 });
  });
  return rufe;
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Notstopp", () => {
  it("setzt den Not-Stopp mit Grund und zeigt ihn danach als Alarm", async () => {
    const rufe = server({ aktiv: false, grund: "", geaendertAt: null, startsperre: null });
    vi.spyOn(window, "prompt").mockReturnValue("Falscher Anruf");
    render(<Notstopp />);
    await userEvent.click(await screen.findByRole("button", { name: /Not-Stopp: alles anhalten/ }));
    const post = rufe.find(r => r.init?.method === "POST")!;
    expect(post.url).toMatch(/\/api\/lukas\/notstopp$/);
    expect(JSON.parse(String(post.init!.body))).toEqual({ aktiv: true, grund: "Falscher Anruf" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Not-Stopp aktiv");
  });

  it("Abbrechen im Dialog setzt nichts", async () => {
    const rufe = server({ aktiv: false, grund: "", geaendertAt: null, startsperre: null });
    vi.spyOn(window, "prompt").mockReturnValue(null);
    render(<Notstopp />);
    await userEvent.click(await screen.findByRole("button", { name: /Not-Stopp: alles anhalten/ }));
    expect(rufe.some(r => r.init?.method === "POST")).toBe(false);
  });

  it("hebt einen aktiven Not-Stopp auf", async () => {
    const rufe = server({ aktiv: true, grund: "Test", geaendertAt: null, startsperre: null });
    render(<Notstopp />);
    await userEvent.click(await screen.findByRole("button", { name: /Aufheben/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(JSON.parse(String(rufe.find(r => r.init?.method === "POST")!.init!.body)).aktiv).toBe(false);
  });

  it("zeigt unklare Aktionen und markiert sie als geklaert", async () => {
    const rufe = server({ aktiv: false, grund: "", geaendertAt: null, startsperre: null },
      [{ id: 5, werkzeug: "ruf_an", ergebnis: "Prozess wurde beendet", createdAt: new Date().toISOString() }]);
    render(<Notstopp />);
    expect(await screen.findByText("ruf_an")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Geprüft" }));
    await waitFor(() => expect(screen.queryByText("ruf_an")).toBeNull());
    expect(rufe.some(r => r.url.endsWith("/api/lukas/aktionen/5/geklaert") && r.init?.method === "POST")).toBe(true);
  });
});
