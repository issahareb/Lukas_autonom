// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The metrics page. It exists because of a single sentence from the README: you could calculate if
 * today is more than yesterday, but no one was told. So the tests here are primarily checking
 * whether it's said — and whether "no data" is distinguished from "the value is zero." If you
 * confuse the two, a day without a single call looks like a day with a perfect balance.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Metrics from "./metrics";

const tag = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

const emptyTag = (i: number) => ({
  tag: tag(i),
  werkzeugAufrufe: 0,
  werkzeugFehler: 0,
  fehlerquote: null,
  modellAufrufe: 0,
  tokenRein: 0,
  tokenRaus: 0,
  cacheQuote: null,
  freigabenGefragt: 0,
  freigabenErteilt: 0,
  meldungenNeu: 0,
  stoerungen: 0,
});

function withData(data: unknown) {
  vi.stubGlobal("fetch", (url: string) =>
    Promise.resolve(
      new Response(JSON.stringify(String(url).endsWith("/verbrauch") ? { stand: new Date().toISOString(), tageswerte: [], modelle: [], liveModelle: [], guthaben: null } : data), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
}

const basic = {
  reihe: Array.from({ length: 14 }, (_, i) => emptyTag(13 - i)),
  auffaelligkeiten: [],
  jetzt: { freigabenOffen: 0, meldungenOffen: 0 },
  schlechtesteWerkzeuge: [],
};

describe("Kennzahlen", () => {
  it("keeps the page and pending approvals visible when the series is empty", async () => {
    withData({ ...basic, reihe: [], jetzt: { freigabenOffen: 3, meldungenOffen: 0 } });
    const { container } = render(<Metrics />);
    expect(await screen.findByText("Noch keine Tageswerte vorhanden.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Kennzahlen", level: 1 })).toBeVisible();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(container.querySelector(".kennzahl-balken")).toBeNull();
    expect(screen.queryByText(/Keine Auffälligkeit/)).not.toBeInTheDocument();
  });

  it("shows a loading error for incomplete metrics while retaining the page", async () => {
    withData({ ...basic, jetzt: null });
    render(<Metrics />);
    expect(await screen.findByText(/Kennzahlen konnten nicht geladen werden/)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Kennzahlen", level: 1 })).toBeVisible();
  });

  it("Says a warning as a warning – not only in red", async () => {
    withData({
      ...basic,
      auffaelligkeiten: [
        {
          kennzahl: "werkzeug-fehlerquote",
          heute: 0.45,
          ueblich: 0.1,
          schwere: "warnung",
          satz: "Heute scheitern 45 % der Werkzeugaufrufe (9 von 20). Üblich sind 10 %.",
        },
      ],
    });
    render(<Metrics />);

    expect(await screen.findByText(/Warnung · werkzeug-fehlerquote/)).toBeInTheDocument();
    expect(screen.getByText(/45 % der Werkzeugaufrufe/)).toBeInTheDocument();
  });

  it("Differentiates warning from warning", async () => {
    withData({
      ...basic,
      auffaelligkeiten: [
        {
          kennzahl: "cache-quote",
          heute: 0.1,
          ueblich: 0.5,
          schwere: "hinweis",
          satz: "Vom Prompt kommen heute nur 10 % aus dem Cache, sonst 50 %.",
        },
      ],
    });
    render(<Metrics />);

    expect(await screen.findByText(/Hinweis · cache-quote/)).toBeInTheDocument();
    expect(screen.queryByText(/Warnung ·/)).not.toBeInTheDocument();
  });

  /*
   * Empty is a result, not a blank page. If you don't read anything here, you should know that it
   * was measured and nothing was noticed — otherwise you think the page is broken and you won't look
   * at it at all.
   */
  it("Labels the inconspicuous case, instead of not displaying anything", async () => {
    withData(basic);
    render(<Metrics />);
    expect(await screen.findByText(/Keine Auffälligkeit/)).toBeInTheDocument();
  });

  it("shows 'no data' as - and not as 0", async () => {
    /*
     * A day without a single tool call has NO error rate. Reading "0%" would be the best day of the
     * week — in fact, nothing was going on.
     */
    withData(basic);
    render(<Metrics />);

    await screen.findByText(/Keine Auffälligkeit/);
    const card = screen.getByText("Werkzeuge gescheitert").closest(".kennzahl-verlauf");
    expect(card?.textContent).toContain("–");
    expect(card?.textContent).not.toMatch(/\b0\b/);
  });

  it("shows the open state as a number", async () => {
    withData({ ...basic, jetzt: { freigabenOffen: 3, meldungenOffen: 1 } });
    render(<Metrics />);

    await screen.findByText("Freigaben offen");
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("In the case of failing tools, the reason, not only the number", async () => {
    withData({
      ...basic,
      schlechtesteWerkzeuge: [
        { schluessel: "browser_do@kunde.de", fehler: 12, grund: "Element nicht gefunden" },
      ],
    });
    render(<Metrics />);

    expect(await screen.findByText("browser_do@kunde.de")).toBeInTheDocument();
    expect(screen.getByText("Element nicht gefunden")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("Do not conceal a charge error", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("nope", { status: 500 })));
    render(<Metrics />);
    expect(await screen.findByText(/^Die Kennzahlen konnten nicht geladen werden/)).toBeInTheDocument();
  });

  it("Take the token with you", async () => {
    localStorage.setItem("lukas_token", "geheim-123");
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return Promise.resolve(
        new Response(JSON.stringify(String(url).endsWith("/verbrauch") ? { stand: new Date().toISOString(), tageswerte: [], modelle: [], liveModelle: [], guthaben: null } : basic), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    render(<Metrics />);

    await screen.findByText(/Keine Auffälligkeit/);
    const metrics = calls.find(r => r.url === "/api/lukas/kennzahlen");
    expect(metrics).toBeDefined();
    expect((metrics?.init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer geheim-123",
    );
  });
});
