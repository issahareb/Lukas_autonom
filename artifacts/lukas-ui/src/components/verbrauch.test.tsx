// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Verbrauch from "./verbrauch";

vi.mock("./verbrauch-fallstudie", () => ({default: () => null}));

const tokens = { aufrufe: 12, eingabe: 1_000_000, ausgabe: 200_000, cacheLesen: 400_000, cacheSchreiben: 100, gesamt: 1_600_100 };
const bericht = {
  stand: "2026-10-05T10:00:00Z", guthaben: { usd: 42.5, organisation: "Anna", bestaetigtAt: "2026-10-04T09:00:00Z" },
  tageswerte: [
    { ...tokens, tag: "2026-10-04", erfasst: true, liveSekunden: 120, liveSitzungen: 1, liveOhneMesswert: 0, liveOffen: 0 },
    { ...tokens, aufrufe: 0, gesamt: 0, tag: "2026-10-05", erfasst: false, liveSekunden: 0, liveSitzungen: 0, liveOhneMesswert: 0, liveOffen: 0 },
  ],
  modelle: [{ ...tokens, provider: "openai", model: "gpt-6.1-sol", quelle: "chat" }],
  liveModelle: [{ model: "gpt-live-1", quelle: "telefon", sekunden: 120, sitzungen: 1, ohneMesswert: 0, offen: 0 }],
};

describe("Verbrauch und Guthaben", () => {
  it("zeigt exakte Zahlen, Messlücken und den datierten manuellen Guthabenstand", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(bericht)));
    render(<Verbrauch />);
    expect(await screen.findByText("1.600.100 Tokens")).toBeInTheDocument();
    expect(screen.getByText("Keine Tokenmessung")).toBeInTheDocument();
    expect(screen.getByText(/Manuell bestätigt/)).toHaveTextContent("Anna");
    expect(screen.getByText(/keine Live-Abfrage/)).toBeInTheDocument();
    expect(screen.getByText("2 Minuten")).toBeInTheDocument();
    const row = screen.getByText("gpt-6.1-sol").closest("tr")!;
    expect(within(row).getByText("400.000")).toBeInTheDocument();
  });
  it("speichert USD mit Organisation und behält bei Fehlern den bisherigen Stand", async () => {
    const calls: {url: string; init?: RequestInit}[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({url, init}); return init?.method === "PUT" ? new Response("", {status:503}) : Response.json(bericht);
    });
    localStorage.setItem("lukas_token", "test-only");
    render(<Verbrauch />);
    await screen.findByText(/Manuell bestätigt/);
    await userEvent.click(screen.getByText("Guthabenstand übernehmen"));
    await userEvent.type(screen.getByLabelText("OpenAI-Organisation"), "Meine Organisation");
    await userEvent.type(screen.getByLabelText("Guthaben in USD"), "17,25");
    await userEvent.click(screen.getByRole("button", {name:"Als aktuellen Stand speichern"}));
    await screen.findByText(/Speichern fehlgeschlagen/);
    const put = calls.find(c => c.init?.method === "PUT")!;
    expect(put.url).toBe("/api/lukas/openai-guthaben");
    expect(JSON.parse(String(put.init?.body))).toEqual({usd:17.25, organisation:"Meine Organisation"});
    expect((put.init?.headers as Record<string,string>).Authorization).toBe("Bearer test-only");
    expect(screen.getByLabelText("Guthaben in USD")).toHaveValue("17,25");
    expect(screen.getByText(/Manuell bestätigt/)).toHaveTextContent("Anna");
  });
  it("behält Messwerte bei fehlgeschlagener Aktualisierung sichtbar", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(bericht)).mockResolvedValue(new Response("", {status:503})));
    render(<Verbrauch />);
    await screen.findByText("1.600.100 Tokens");
    await userEvent.click(screen.getByRole("button", {name:"Aktualisieren"}));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("letzten erfolgreichen Abruf"));
    expect(screen.getByText("1.600.100 Tokens")).toBeInTheDocument();
  });
});

it("formats usage for English, keeps UTC times and preserves the balance payload", async () => {
  localStorage.setItem("lukas_sprache","en");
  const fetch = vi.fn(async (_url:string, init?: RequestInit) =>
    init?.method==="PUT" ? new Response("", {status:200}) : Response.json(bericht));
  vi.stubGlobal("fetch",fetch);
  render(<Verbrauch />);
  expect(await screen.findByText("1,600,100 tokens")).toBeInTheDocument();
  expect(screen.getByText("$42.50")).toBeInTheDocument();
  expect(screen.getByText(/Manually confirmed/)).toHaveTextContent("UTC");
  expect(screen.getByText(/This saved balance/)).toHaveTextContent("does not update automatically");
  expect(screen.getByText("2 minutes")).toBeInTheDocument();
  await userEvent.click(screen.getByText("Record balance"));
  await userEvent.type(screen.getByLabelText("OpenAI organization"),"Test GmbH");
  await userEvent.type(screen.getByLabelText("Balance in USD"),"17.25");
  await userEvent.click(screen.getByRole("button",{name:"Save current balance"}));
  expect(await screen.findByRole("status")).toHaveTextContent("Balance saved");
  const put=fetch.mock.calls.find(([,init])=>init?.method==="PUT")!;
  expect(put[0]).toBe("/api/lukas/openai-guthaben");
  expect(JSON.parse(String(put[1]?.body))).toEqual({usd:17.25,organisation:"Test GmbH"});
});
it("distinguishes no measurement, incomplete receipts and an explicitly measured zero", async () => {
  localStorage.setItem("lukas_sprache","en");
  const context = {systemZeichen:1024,verlaufZeichen:0,ergebnisZeichen:500,schemaZeichen:100,werkzeuge:2};
  const partial={id:"x",model:"model-a",quelle:"autonomie",phase:"start",status:"ok",eingabe:24,ausgabe:null,cacheLesen:0,cacheSchreiben:null,kontext:context};
  const item={id:"1",conversationId:42,quelle:"autonomie",status:"antwort",gestartetAt:bericht.stand,gesamt:0,ohneMesswert:1,aufrufe:[partial]};
  const data={...bericht,tageswerte:[bericht.tageswerte[1]],modelle:[],guthaben:null,
    auftraege:[item,{...item,id:"2",ohneMesswert:0,aufrufe:[{...partial,ausgabe:0,eingabe:0,cacheSchreiben:0}]}]};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(data)));
  render(<Verbrauch/>);
  expect(await screen.findByText("No measurements for this period.")).toBeInTheDocument();
  expect(screen.getByText(/No complete token record/)).toHaveTextContent("Autonomous work");
  expect(screen.getByText(/1 incomplete record/)).toHaveTextContent("partial total");
  expect(screen.getAllByText(/ · 0 tokens · /)).toHaveLength(1);
  expect(screen.getByText(/Input 24/)).toHaveTextContent("Output unknown");
  expect(screen.getAllByText(/instructions and knowledge 1,024/)).toHaveLength(2);
  expect(screen.getByText("No confirmed balance yet")).toBeInTheDocument();
});
