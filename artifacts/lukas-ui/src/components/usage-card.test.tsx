// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { duration, TodayPanel, type Credit, type Limits } from "./usage-card";

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const openai: Credit = { id: "openai", name: "OpenAI", leftUsd: 18.33, leftPercent: 91, totalUsd: 20, spentUsd: 1.671, basis: "entered", asOf: "2026-12-29T09:00:00Z" };
const unknown: Credit = { id: "anthropic", name: "Anthropic (Claude)", leftUsd: null, leftPercent: null, totalUsd: null, spentUsd: null, basis: null, asOf: null };
const limits = (more: Partial<Limits> = {}): Limits => ({
  now: ago(0), plan: null, credits: [openai, unknown],
  today: { usd: 1.236, tokens: 1_600_000, cachedPercent: 43, calls: 12, unpriced: 0, since: ago(3600) }, running: [], ...more,
});
const calls: { url: string; init?: RequestInit }[] = [];
function serve(answer: () => Limits | Response, put = () => Response.json({ ok: true })) {
  calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (init?.method === "PUT") return put();
    const value = answer();
    return value instanceof Response ? value : Response.json(value);
  });
}
beforeEach(() => localStorage.setItem("lukas_token", "test-only"));

it("shows what is left of the balance, today's spending and an empty now", async () => {
  serve(() => limits());
  render(<TodayPanel />);
  expect(await screen.findByText("91 % übrig")).toBeInTheDocument();
  expect(screen.getByText("18,33 $")).toBeInTheDocument();
  expect(screen.getByRole("meter", { name: "OpenAI" })).toHaveAttribute("aria-valuenow", "91");
  expect(screen.getByText(/von 20 \$ seit 29\. Dezember/)).toBeInTheDocument();
  expect(screen.getByText("1,24 $")).toBeInTheDocument();
  expect(screen.getByText(/43 % aus dem Cache/)).toBeInTheDocument();
  expect(screen.getByText("Gerade läuft nichts.")).toBeInTheDocument();
  // The start of the day is midnight here, not in UTC.
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  expect(decodeURIComponent(calls[0].url)).toBe("/api/lukas/limits?since=" + midnight.toISOString());
});

it("asks for a balance the provider does not tell and keeps the entry if saving fails", async () => {
  let fail = true;
  serve(() => limits(), () => fail ? new Response("", { status: 503 }) : Response.json({ ok: true }));
  render(<TodayPanel />);
  await userEvent.click(await screen.findByRole("button", { name: "Guthaben eintragen" }));
  const field = screen.getByLabelText(/Guthaben bei Anthropic/);
  await userEvent.type(field, "viel");
  await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(screen.getByRole("alert")).toHaveTextContent("25 oder 12,50");
  expect(calls.some(c => c.init?.method === "PUT")).toBe(false);
  await userEvent.clear(field); await userEvent.type(field, "12,50");
  await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(await screen.findByText("Das Guthaben konnte nicht gespeichert werden.")).toBeInTheDocument();
  expect(field).toHaveValue("12,50");
  fail = false;
  await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(screen.queryByLabelText(/Guthaben bei Anthropic/)).toBeNull());
  const put = calls.filter(c => c.init?.method === "PUT").at(-1)!;
  expect(put.url).toBe("/api/lukas/limits/credit/anthropic");
  expect(JSON.parse(String(put.init?.body))).toEqual({ usd: 12.5 });
});

it("shows session and week of a subscription instead of a balance and marks a low rest", async () => {
  serve(() => limits({ plan: { name: "Pro",
    session: { leftPercent: 72, resetsAt: ago(-(3600 + 57 * 60 + 30)), seconds: 5 * 3600 },
    week: { leftPercent: 1, resetsAt: ago(-(2 * 86400 + 3 * 3600 + 30)), seconds: 7 * 86400 } } }));
  render(<TodayPanel />);
  const session = (await screen.findByText("Sitzung")).closest(".today-meter")!;
  expect(session).toHaveTextContent("1h 57min"); expect(session).toHaveTextContent("72 % übrig");
  expect(session).not.toHaveAttribute("data-low");
  const week = screen.getByText("Woche").closest(".today-meter")!;
  expect(week).toHaveTextContent("2d 3h"); expect(week).toHaveAttribute("data-low");
  expect(screen.getByText("Pro")).toBeInTheDocument();
  expect(screen.queryByText("OpenAI")).toBeNull();
});

it("lists the work that is running with its time, model and cost", async () => {
  serve(() => limits({ running: [{ id: "a", source: "chat", conversationId: 7, startedAt: ago(54.2), model: "gpt-6.2-sol", outputTokens: 3000, usd: 0.16 },
    { id: "b", source: "neu", conversationId: null, startedAt: ago(1), model: null, outputTokens: 0, usd: 0 }] }));
  render(<TodayPanel />);
  const [first, second] = await screen.findAllByRole("listitem");
  expect(within(first).getByText("Chat")).toBeInTheDocument();
  expect(first).toHaveTextContent(/0:5[45]/); expect(first).toHaveTextContent("gpt-6.2-sol · 3000 geschrieben · 0,16 $");
  expect(second).toHaveTextContent("Andere Arbeit"); expect(second).toHaveTextContent("Gerade gestartet");
});

it("names missing prices, own models and an unreachable server honestly", async () => {
  serve(() => limits({ credits: [], today: { usd: 0.004, tokens: 900, cachedPercent: null, calls: 3, unpriced: 2, since: ago(60) } }));
  const { unmount } = render(<TodayPanel />);
  expect(await screen.findByText("< 0,01 $")).toBeInTheDocument();
  expect(screen.getByText("2 Aufrufe ohne bekannten Preis sind nicht enthalten.")).toBeInTheDocument();
  expect(screen.getByText(/Eigene Modelle kosten hier nichts/)).toBeInTheDocument();
  unmount();
  serve(() => new Response("", { status: 503 }));
  render(<TodayPanel />);
  expect(await screen.findByText("Verbrauch nicht erreichbar")).toBeInTheDocument();
});

it("writes durations short", () => {
  expect([duration(54, true), duration(3725, true), duration(59), duration(7020), duration(200_000), duration(-5, true)]).toEqual(["0:54", "1:02:05", "0min", "1h 57min", "2d 7h", "0:00"]);
});

it("splits search fees from token estimates and legacy totals", async () => {
  serve(() => limits({today:{...limits().today,usd:0.456,breakdown:{
    tokenUsd:0.426,searchUsd:0.03,searches:3,otherUsd:0,
  }}}));
  render(<TodayPanel />);
  await userEvent.click(await screen.findByText("Kosten aufschlüsseln"));
  expect(screen.getByText("0,46 $")).toBeInTheDocument();
  expect(screen.getByText(/Geschätzte Tokenkosten/)).toHaveTextContent("0,43 $");
  expect(screen.getByText(/Erfasste Websuchen/)).toHaveTextContent("(3) · 0,03 $");
  expect(screen.queryByText(/Sammelbelege/)).toBeNull();
});
