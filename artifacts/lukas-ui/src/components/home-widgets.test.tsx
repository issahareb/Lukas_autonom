// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { HomeWidgets } from "./home-widgets";
import { LanguageProvider } from "@/lib/i18n";

const showDay = vi.fn();
const home = (language: "de" | "en" = "de") => <LanguageProvider start={language}>
  <HomeWidgets pending={0} phone={null} hasGoals={false} showDay={showDay}
    inbox={<div>Emergency control</div>}
    tiles={{ focus: "Focus", phone: "Phone", website: "Site", usage: "Usage", goals: "Goals", memory: "Memory" }}/>
</LanguageProvider>;

beforeEach(() => {
  showDay.mockClear();
  vi.spyOn(globalThis,"fetch").mockResolvedValue(new Response("{}"));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

const withDeck = () => localStorage.setItem("lukas.home.widgets.v1", JSON.stringify(["suggestions","focus","phone","website","usage","goals","memory"]));

it("starts without the deck, because prompts already stand above, and brings it back on request", async () => {
  const user = userEvent.setup();
  render(home());
  expect(screen.queryByLabelText("Vorschläge")).toBeNull();
  await user.click(screen.getByText("Widgets anpassen"));
  await user.click(screen.getByRole("button", { name: "Vorschläge" }));
  expect(screen.getByRole("region", { name: "Vorschläge" })).toHaveTextContent("Starte mit deinem Tagesüberblick");
});

it("expands the deck before acting and uses the existing daily shortcut", async () => {
  withDeck();
  const user = userEvent.setup();
  render(home());
  await user.click(screen.getByText("Starte mit deinem Tagesüberblick"));
  expect(showDay).not.toHaveBeenCalled();
  await user.click(screen.getByText("Tagesüberblick öffnen"));
  expect(showDay).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

it("persists widget order and removal without hiding safety controls", async () => {
  withDeck();
  const user = userEvent.setup();
  const first = render(home());
  await user.click(screen.getByText("Widgets anpassen"));
  await user.click(screen.getByText("Einnahmen"));
  await user.click(screen.getByLabelText("Einnahmen nach unten"));
  await user.click(screen.getByLabelText("Telefon ausblenden"));
  first.unmount();
  const second = render(home());
  const grid = second.container.querySelector(".personal-grid")!;
  expect(grid.children[1]).toHaveTextContent("Vorschläge");
  expect(grid.children[2]).toHaveTextContent("Einnahmen");
  expect(grid).toHaveTextContent("Emergency control");
  expect(grid).not.toHaveTextContent("Phone");
});

it("shows a real campaign signal without exposing the campaign name in suggestions", async () => {
  const user = userEvent.setup();
  localStorage.setItem("lukas.home.widgets.v1", JSON.stringify(["campaigns","suggestions"]));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ campaigns: { revision: 1, snapshot: {
    from:"2026-03-01", to:"2026-03-01", currency:"EUR", cents:100, daily:[],
    campaigns:[{ name:"Private ad", cents:100, clicks:5, conversions:0 }]
  } } }));
  render(home("en"));
  await user.click(await screen.findByText("Check spend without conversions"));
  expect(screen.queryByText("Private ad")).toBeNull();
  await user.click(screen.getByText("Review campaigns"));
  expect(await screen.findByRole("dialog")).toHaveTextContent("Private ad");
  expect(screen.getByRole("dialog")).toHaveTextContent("Reporting only");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("requires a preview and explicit save before replacing a report", async () => {
  const user = userEvent.setup();
  localStorage.setItem("lukas.home.widgets.v1", '["revenue"]');
  localStorage.setItem("lukas_token","synthetic");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({
    currency:"EUR", cents:1012, daily:[{date:"2026-03-01",cents:1012}], from:"2026-03-01", to:"2026-03-01", rows:1,
  })).mockResolvedValueOnce(Response.json({ revision: 1 }));
  render(home("en"));
  await user.click(await screen.findByText("Upload CSV or connect a source"));
  const dialog = within(screen.getByRole("dialog"));
  const csv = "date;amount;currency\n2026-03-01;10.12;EUR";
  const file = new File([csv], "private.csv", { type:"text/csv" });
  Object.defineProperty(file, "text", { value: async () => csv });
  await user.upload(dialog.getByLabelText("Choose CSV"),file);
  expect(await dialog.findByText("Save report")).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(2);
  await user.click(dialog.getByText("Save report"));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/lukas/home-metrics/revenue/import",
    expect.objectContaining({ body:csv, headers: expect.objectContaining({"If-Match":"0",Authorization:"Bearer synthetic"}) })));
  expect(JSON.stringify(localStorage)).not.toContain("10.12");
});
