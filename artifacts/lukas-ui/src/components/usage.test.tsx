// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Usage from "./usage";

vi.mock("./usage-case-study", () => ({default: () => null}));

const tokens = { aufrufe: 12, eingabe: 1_000_000, ausgabe: 200_000, cacheLesen: 400_000, cacheSchreiben: 100, gesamt: 1_600_100 };
const report = {
  stand: "2026-10-05T10:00:00Z",
  tageswerte: [
    { ...tokens, tag: "2026-10-04", erfasst: true, liveSekunden: 120, liveSitzungen: 1, liveOhneMesswert: 0, liveOffen: 0 },
    { ...tokens, aufrufe: 0, gesamt: 0, tag: "2026-10-05", erfasst: false, liveSekunden: 0, liveSitzungen: 0, liveOhneMesswert: 0, liveOffen: 0 },
  ],
  modelle: [{ ...tokens, provider: "openai", model: "gpt-6.1-sol", quelle: "chat" }],
  liveModelle: [{ model: "gpt-live-1", quelle: "telefon", sekunden: 120, sitzungen: 1, ohneMesswert: 0, offen: 0 }],
};

describe("Consumption", () => {
  it("Shows exact numbers and measurement gaps", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(report)));
    render(<Usage />);
    expect(await screen.findByText("1.600.100 Tokens")).toBeInTheDocument();
    expect(screen.getByText("Keine Tokenmessung")).toBeInTheDocument();
    expect(screen.getByText("2 Minuten")).toBeInTheDocument();
    const row = screen.getByText("gpt-6.1-sol").closest("tr")!;
    expect(within(row).getByText("400.000")).toBeInTheDocument();
  });
  it("keeps readings visible in the event of a failed update", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(report)).mockResolvedValue(new Response("", {status:503})));
    render(<Usage />);
    await screen.findByText("1.600.100 Tokens");
    await userEvent.click(screen.getByRole("button", {name:"Aktualisieren"}));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("letzten erfolgreichen Abruf"));
    expect(screen.getByText("1.600.100 Tokens")).toBeInTheDocument();
  });
});

it("formats usage for English and keeps UTC times", async () => {
  localStorage.setItem("lukas_sprache","en");
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(report)));
  render(<Usage />);
  expect(await screen.findByText("1,600,100 tokens")).toBeInTheDocument();
  expect(screen.getByText(/Provider invoices may differ/)).toHaveTextContent("UTC");
  expect(screen.getByText("2 minutes")).toBeInTheDocument();
});
it("distinguishes no measurement, incomplete receipts and an explicitly measured zero", async () => {
  localStorage.setItem("lukas_sprache","en");
  const context = {systemZeichen:1024,verlaufZeichen:0,ergebnisZeichen:500,schemaZeichen:100,werkzeuge:2};
  const partial={id:"x",model:"model-a",quelle:"autonomie",phase:"start",status:"ok",eingabe:24,ausgabe:null,cacheLesen:0,cacheSchreiben:null,kontext:context};
  const item={id:"1",conversationId:42,quelle:"autonomie",status:"antwort",gestartetAt:report.stand,gesamt:0,ohneMesswert:1,aufrufe:[partial]};
  const data={...report,tageswerte:[report.tageswerte[1]],modelle:[],
    auftraege:[item,{...item,id:"2",ohneMesswert:0,aufrufe:[{...partial,ausgabe:0,eingabe:0,cacheSchreiben:0}]}]};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(data)));
  render(<Usage/>);
  expect(await screen.findByText("No measurements for this period.")).toBeInTheDocument();
  expect(screen.getByText(/No complete token record/)).toHaveTextContent("Autonomous work");
  expect(screen.getByText(/1 incomplete record/)).toHaveTextContent("partial total");
  expect(screen.getAllByText(/ · 0 tokens · /)).toHaveLength(1);
  expect(screen.getByText(/Input 24/)).toHaveTextContent("Output unknown");
  expect(screen.getAllByText(/instructions and knowledge 1,024/)).toHaveLength(2);
});
