// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Websites from "./websites";
import { clearHandoff, readHandoff } from "@/lib/chat-draft";

const KEY = "k".repeat(24);
const numbers = {
  site: "beispiel.de", days: 7, fetchedAt: new Date().toISOString(), summary: { active: "0", sessions: "40", views: "90", seconds: "31", depth: "55" }, before: null,
  pages: [], clicks: [], sections: [], scroll: [], exits: [], recent: [], referrers: [], devices: [{ device: "mobile", visits: "30" }, { device: "desktop", visits: "10" }],
  forms: [{ path: "/kontakt", target: "anfrage", starts: "8", attempts: "2", successes: "2", errors: "0", abandoned: "6", pending: "0", fields: ["telefon", "telefon"] }],
};
type Entry = Record<string, unknown>;
let websites: Entry[], calls: { url: string; method: string; body?: unknown }[], refuse: string;
beforeEach(() => {
  websites = []; calls = []; refuse = "";
  const old = readHandoff(); if (old) clearHandoff(old.id);
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = String(input), method = init.method ?? "GET";
    calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith("/stream")) return new Response("", { status: 503 });
    if (url.includes("/analytics")) return Response.json(numbers);
    if (method === "POST") {
      if (refuse) return Response.json({ error: refuse }, { status: 409 });
      const added = { domain: "beispiel.de", art: "eigen", id: 3, schluessel: KEY, letzteDaten: null };
      websites.push(added); return Response.json(added, { status: 201 });
    }
    if (method === "DELETE") { websites = websites.filter(w => w.id !== 3); return new Response(null, { status: 204 }); }
    return Response.json({ websites });
  }));
});

describe("Websites", () => {
  it("connects a website and gives the line of code for it", async () => {
    const user = userEvent.setup();
    render(<Websites />);
    await user.type(await screen.findByRole("textbox", { name: "Adresse deiner Website" }), "www.beispiel.de");
    await user.click(screen.getByRole("button", { name: "Verbinden" }));
    expect(await screen.findByText("Wartet auf den ersten Besuch")).toBeVisible();
    expect(calls.find(c => c.method === "POST")?.body).toEqual({ domain: "www.beispiel.de", sprache: "de" });
    const line = () => screen.getByText(/lukas-visits\.js/, { selector: "pre" }).textContent;
    expect(line()).toBe(`<script src="${window.location.origin}/lukas-visits.js" data-site="${KEY}" async></script>`);
    await user.click(screen.getByRole("radio", { name: /schon ein Einwilligungsbanner/ }));
    expect(line()).toContain('data-consent="own"');
    // This test page is not reachable for visitors either.
    expect(screen.getByRole("note")).toHaveTextContent("keine öffentliche https-Adresse");
  });

  it("shows the server's reason and keeps the address when it is refused", async () => {
    refuse = "Diese Website ist schon verbunden.";
    const user = userEvent.setup();
    render(<Websites />);
    await user.type(await screen.findByRole("textbox"), "beispiel.de");
    await user.click(screen.getByRole("button", { name: "Verbinden" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(refuse);
    expect(screen.getByRole("textbox")).toHaveValue("beispiel.de");
  });

  it("says in plain words what stands out and hands the analysis to Lukas", async () => {
    websites = [{ domain: "beispiel.de", art: "eigen", id: 3, schluessel: KEY, letzteDaten: new Date().toISOString() }];
    render(<Websites />);
    expect(await screen.findByText("6 von 8 begonnenen Anfragen im Formular „anfrage“ auf /kontakt wurden nicht abgeschickt.")).toBeVisible();
    expect(screen.getByText("75 % der Besuche kommen vom Handy.")).toBeVisible();
    expect(screen.queryByText(/lukas-visits\.js/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Von Lukas auswerten lassen" }));
    expect(readHandoff()).toMatchObject({ mode: "send", content: expect.stringContaining("beispiel.de für die letzten 7 Tage") });
  });

  it("removes a website only after a clear confirmation", async () => {
    websites = [{ domain: "beispiel.de", art: "eigen", id: 3, schluessel: KEY, letzteDaten: new Date().toISOString() }];
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const user = userEvent.setup();
    render(<Websites />);
    await user.click(await screen.findByRole("button", { name: "Entfernen" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Alle Zahlen"));
    expect(calls.some(c => c.method === "DELETE")).toBe(false);
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Entfernen" }));
    expect(await screen.findByRole("heading", { name: "Verbinde deine Website" })).toBeVisible();
    expect(calls.find(c => c.method === "DELETE")?.url).toBe("/api/lukas/websites/3");
  });

  it("switches between websites and offers no removal for those from the server's settings", async () => {
    websites = [{ domain: "beispiel.de", art: "eigen", letzteDaten: null }, { domain: "extern.example", art: "extern" }];
    render(<Websites />);
    expect(await screen.findByText(/in den Einstellungen des Servers eingerichtet/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Entfernen" })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "extern.example" }));
    await waitFor(() => expect(calls.some(c => c.url.includes("/extern/analytics?site=extern.example"))).toBe(true));
  });
});
