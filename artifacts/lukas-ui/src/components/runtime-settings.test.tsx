// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { HeartbeatSetting, FrontierSetting, type RuntimeAnswer } from "./runtime-settings";
import { serverMock } from "@/test/mock-server";
import { LanguageProvider } from "@/lib/i18n";

function stand(b: Partial<RuntimeAnswer["betrieb"]> = {}, extra: Partial<RuntimeAnswer> = {}): RuntimeAnswer {
  const runtime = { herzschlagMin: 270, ruhetaktMin: 270, premium: "fragen" as const, ...b };
  return {
    betrieb: runtime,
    herzschlag: { minuten: runtime.herzschlagMin, quelle: "dashboard" },
    ruhetakt: { minuten: runtime.ruhetaktMin, quelle: "dashboard" },
    frontierModelle: [{ spec: "openai:gpt-6.3-astra", name: "GPT-6.3 Astra" }, { spec: "anthropic:claude-opus-5-6", name: "Claude Opus 5.6" }],
    naechsterHerzschlag: new Date().toISOString(),
    ...extra,
  };
}

function server(start: RuntimeAnswer) {
  let current = start;
  return serverMock((r) => {
    if (r.pfad !== "/lukas/betrieb") return undefined;
    if (r.methode === "PUT") current = stand({ ...current.betrieb, ...(r.body as object) });
    return { body: current };
  });
}

describe("Frontier models", () => {
  it("asks by default, names the models and the last switches, and can be changed", async () => {
    const change = [{ zeit: new Date().toISOString(), von: "local:llama-4", nach: "openai:gpt-6.3-astra", grund: "2 Runden in Folge gescheitert", anbieterGewechselt: true }];
    const calls = server(stand({}, { modellWechsel: change }));
    render(<FrontierSetting />);
    expect(await screen.findByText("Verfügbar: GPT-6.3 Astra, Claude Opus 5.6")).toBeInTheDocument();
    expect(screen.getByText(/Letzte Modellwechsel \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/local:llama-4 → openai:gpt-6.3-astra \(anderer Anbieter\)/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Nachfragen" })).toBeChecked();
    expect(screen.getByText(/fragt Lukas im Chat/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Automatisch" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Automatisch" })).toBeChecked());
    expect(screen.getByText(/ohne Rückfrage/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Aus" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Aus" })).toBeChecked());
    expect(calls.filter((r) => r.methode === "PUT").map((r) => r.body)).toEqual([{ premium: "automatisch" }, { premium: "aus" }]);
    expect(screen.queryByText(/Verfügbar/)).toBeNull();
  });
});

describe("Herzschlag", () => {
  it("explains an unfunded background worker in German without promising an execution", async () => {
    server(stand({}, {autonomousSpending:"missing"}));
    render(<LanguageProvider start="de"><HeartbeatSetting /></LanguageProvider>);
    expect(await screen.findByText(/Kein Monatsbudget/)).toBeInTheDocument();
    expect(screen.queryByText(/Nächster Herzschlag/)).not.toBeInTheDocument();
    expect(screen.getByRole("link",{name:/Budget festlegen/})).toHaveAttribute("href","#work-budget");
  });
  it("shows a used-up budget and updates once the budget card saves a new amount", async () => {
    let funding: RuntimeAnswer["autonomousSpending"] = "exhausted";
    serverMock(() => ({ body: stand({}, { autonomousSpending: funding }) }));
    render(<LanguageProvider start="en"><HeartbeatSetting /></LanguageProvider>);
    expect(await screen.findByText(/does not cover another run/)).toBeInTheDocument();
    funding = "available";
    window.dispatchEvent(new Event("lukas:work-budget"));
    expect(await screen.findByText(/Next heartbeat/)).toBeInTheDocument();
    expect(screen.queryByText(/does not cover another run/)).not.toBeInTheDocument();
  });
  it("distinguishes an exhausted account from the free local mode", async () => {
    server(stand({}, {autonomousSpending:"unavailable"}));
    render(<LanguageProvider start="en"><HeartbeatSetting /></LanguageProvider>);
    expect(await screen.findByText(/No funded model route/)).toBeInTheDocument();
    expect(screen.queryByText(/Next heartbeat/)).not.toBeInTheDocument();
  });
  it("identifies local-only background spending authority and preserves scheduling", async () => {
    server(stand({}, {autonomousSpending:"local"}));
    render(<LanguageProvider start="en"><HeartbeatSetting /></LanguageProvider>);
    expect(await screen.findByText(/approved free local model/)).toBeInTheDocument();
    expect(screen.getByText(/Next heartbeat/)).toBeInTheDocument();
  });
  it("shows the active clock and saves a new clock", async () => {
    const calls = server(stand());
    render(<HeartbeatSetting />);
    expect(await screen.findByRole("radio", { name: "4½ h" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Nächster Herzschlag:/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "30 min" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "30 min" })).toHaveAttribute("aria-checked", "true"));
    expect(calls.find((r) => r.methode === "PUT")?.body).toEqual({ herzschlagMin: 30 });
    expect(screen.getByText("Automatische Aufwachpunkte")).toBeInTheDocument();
  });

  it("‘Only on occasion’ sets the rest period to 0", async () => {
    const calls = server(stand());
    render(<HeartbeatSetting />);
    await userEvent.click(await screen.findByRole("radio", { name: "Nur bei Anlass" }));
    await waitFor(() => expect(calls.some((r) => r.methode === "PUT" && (r.body as { ruhetaktMin?: number }).ruhetaktMin === 0)).toBe(true));
  });

  it("locks the selection if the hoster sets the clock by variable", async () => {
    server(stand({}, { herzschlag: { minuten: 45, quelle: "variable" } }));
    render(<HeartbeatSetting />);
    expect(await screen.findByText(/LUKAS_AUTONOMY_INTERVAL_MIN/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "45 min" })).toBeDisabled();
  });

  it("Appears in English if the language is English", async () => {
    server(stand());
    render(<LanguageProvider start="en"><HeartbeatSetting /></LanguageProvider>);
    expect(await screen.findByText("Heartbeat")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Only when something happens" })).toBeInTheDocument();
  });
});
