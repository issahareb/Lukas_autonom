// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Money must only move after a clear decision: a suggestion is no approval,
 * a rejected save must not look saved, and an unknown price must be visible.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { serverMock } from "@/test/mock-server";
import { readAmount, WorkBudgetSetting, type WorkBudgetAnswer } from "./work-budget";

const state = (extra: Partial<WorkBudgetAnswer> = {}): WorkBudgetAnswer => ({
  status: "missing", separateAccount: false, monthlyUsd: null, dailyUsd: null, suggestedUsd: 20, spentUsd: 0, heldUsd: 0, todayUsd: 0,
  remainingUsd: 0, limitedBy: null, resetsAt: "2027-01-01T00:00:00.000Z", waitingJobs: 0, pricesChecked: "2026-12-22",
  models: [{ id: "openai:gpt-6-luna", basis: "list", inputUsd: 0.1, outputUsd: 0.5 }], rates: {}, ...extra,
});
/** The server keeps what was saved, like the real one. */
function server(start: WorkBudgetAnswer) {
  let now = start;
  return serverMock((r) => {
    if (r.methode === "PUT") now = { ...now, ...(r.body as Partial<WorkBudgetAnswer>), status: (r.body as WorkBudgetAnswer).monthlyUsd ? "available" : "missing" };
    return { body: now };
  });
}
const show = (language: "de" | "en" = "de") => render(<LanguageProvider start={language}><WorkBudgetSetting /></LanguageProvider>);
const puts = (calls: ReturnType<typeof serverMock>) => calls.filter((r) => r.methode === "PUT").map((r) => r.body);

describe("Budget für selbstständige Arbeit", () => {
  it("names waiting work and does not preselect the suggestion", async () => {
    const calls = server(state({ waitingJobs: 2 }));
    show();
    expect(await screen.findByText(/Noch kein Betrag festgelegt.*2 Daueraufträge sind fällig und warten/)).toBeInTheDocument();
    expect(screen.queryByRole("radio", { checked: true })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Betrag wählen" })).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: /20.*Vorschlag/ }));
    expect(puts(calls)).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: /20.* im Monat erlauben/ }));
    expect(await screen.findByText("Gespeichert")).toBeInTheDocument();
    expect(puts(calls)).toEqual([{ monthlyUsd: 20, dailyUsd: null }]);
    expect(screen.queryByText(/Noch kein Betrag/)).not.toBeInTheDocument();
  });
  it("shows spent, reserved and today's amounts and can withdraw the approval", async () => {
    const calls = server(state({ status: "available", monthlyUsd: 20, dailyUsd: 2, spentUsd: 5, heldUsd: 1, todayUsd: 0.4, remainingUsd: 14 }));
    show("en");
    expect(await screen.findByText("of $20 used this month")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "30");
    expect(screen.getByText(/\$1 reserved for requests/)).toBeInTheDocument();
    expect(screen.getByText("Today: $0.40 of $2")).toBeInTheDocument();
    expect(screen.getByText("Starts again on January 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "$20 per month allowed" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Stop autonomous spending" }));
    await waitFor(() => expect(puts(calls)).toEqual([{ monthlyUsd: null, dailyUsd: null }]));
    expect(await screen.findByText(/No amount is set/)).toBeInTheDocument();
  });
  it("rejects unclear amounts before saving", async () => {
    const calls = server(state());
    show();
    await userEvent.click(await screen.findByRole("radio", { name: "Eigener Betrag" }));
    const field = screen.getByLabelText("Betrag pro Monat in US-Dollar");
    for (const text of ["0", "1.000,00", "-5", "zwanzig", "1e3"]) {
      await userEvent.clear(field);
      await userEvent.type(field, text);
      expect(screen.getByRole("button", { name: /Betrag wählen/ })).toBeDisabled();
    }
    await userEvent.clear(field);
    await userEvent.type(field, "12,50");
    await userEvent.type(screen.getByLabelText(/Tageslimit/), "0");
    expect(screen.getByRole("button", { name: /12,50/ })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText(/Tageslimit/));
    await userEvent.type(screen.getByLabelText(/Tageslimit/), "1,5");
    await userEvent.click(screen.getByRole("button", { name: /12,50/ }));
    await waitFor(() => expect(puts(calls)).toEqual([{ monthlyUsd: 12.5, dailyUsd: 1.5 }]));
  });
  it("explains an unknown price and marks an own model as free only on request", async () => {
    const calls = server(state({ status: "available", monthlyUsd: 20, models: [{ id: "local:qwen", basis: "fallback", inputUsd: 10, outputUsd: 50 }], rates: { "openai:x": { inputUsd: 1, outputUsd: 2 } } }));
    show();
    expect(await screen.findByText(/Für qwen kenne ich keinen Preis/)).toBeInTheDocument();
    await userEvent.click(screen.getByText("So werden die Kosten berechnet"));
    await userEvent.click(screen.getByRole("button", { name: "Preis ändern: qwen" }));
    expect(puts(calls)).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: /eigenen Rechner/ }));
    await waitFor(() => expect(puts(calls)).toEqual([{ monthlyUsd: 20, dailyUsd: null, rates: { "openai:x": { inputUsd: 1, outputUsd: 2 }, "local:qwen": { inputUsd: 0, outputUsd: 0 } } }]));
  });
  it("points to a separately provisioned account instead of offering an unused amount", async () => {
    server(state({ separateAccount: true, status: "available" }));
    show("en");
    expect(await screen.findByText(/A separate spending account is configured/)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });
  it("does not claim success if saving fails", async () => {
    serverMock((r) => (r.methode === "PUT" ? { status: 503, body: { error: "Das Budget konnte nicht gespeichert werden." } } : { body: state() }));
    show("en");
    await userEvent.click(await screen.findByRole("radio", { name: "$5" }));
    await userEvent.click(screen.getByRole("button", { name: /Allow \$5/ }));
    expect(await screen.findByText(/The budget could not be saved/)).toBeInTheDocument();
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });
  it("stays away while no AI is connected or the model is free anyway", async () => {
    for (const extra of [{ counts: "none" as const }, { counts: "tokens" as const, status: "local" as const }]) {
      server(state(extra));
      const { container, unmount } = show();
      await waitFor(() => expect(container.querySelector(".work-budget-empty")).not.toBeNull());
      expect(screen.queryByText("Budget für selbstständige Arbeit")).not.toBeInTheDocument();
      unmount();
    }
  });
  it("counts tokens instead of money for a model on the own machine", async () => {
    const calls = server(state({ counts: "tokens", monthlyTokens: null, suggestedTokens: 20_000_000 }));
    show();
    expect(await screen.findByText(/kostet kein Geld/)).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /20 Mio. Token.*Vorschlag/ }));
    expect(puts(calls)).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: /20 Mio. Token im Monat erlauben/ }));
    await waitFor(() => expect(puts(calls)).toEqual([{ monthlyUsd: null, dailyUsd: null, monthlyTokens: 20_000_000 }]));
    expect(await screen.findByText(/von 20 Mio. Token/)).toBeInTheDocument();
  });
  it("reads both decimal separators and nothing ambiguous", () => {
    expect(["20", "7,5", "7.50", " 3 "].map(readAmount)).toEqual([20, 7.5, 7.5, 3]);
    expect(["", "1.000", "1,234", "1 000", "$5", "٥", "1.2.3"].map(readAmount)).toEqual(Array(7).fill(null));
  });
});
