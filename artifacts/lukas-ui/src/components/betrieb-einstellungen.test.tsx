// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { HerzschlagEinstellung, PremiumSchalter, type BetriebAntwort } from "./betrieb-einstellungen";
import { serverAttrappe } from "@/test/server-attrappe";
import { SprachProvider } from "@/lib/i18n";

function stand(b: Partial<BetriebAntwort["betrieb"]> = {}, extra: Partial<BetriebAntwort> = {}): BetriebAntwort {
  const betrieb = { herzschlagMin: 270, ruhetaktMin: 270, premiumErlaubt: false, ...b };
  return {
    betrieb,
    herzschlag: { minuten: betrieb.herzschlagMin, quelle: "dashboard" },
    ruhetakt: { minuten: betrieb.ruhetaktMin, quelle: "dashboard" },
    premiumKandidaten: { openai: "openai:gpt-6.3-astra" },
    naechsterHerzschlag: new Date().toISOString(),
    ...extra,
  };
}

function server(start: BetriebAntwort) {
  let aktuell = start;
  return serverAttrappe((r) => {
    if (r.pfad !== "/lukas/betrieb") return undefined;
    if (r.methode === "PUT") aktuell = stand({ ...aktuell.betrieb, ...(r.body as object) });
    return { body: aktuell };
  });
}

describe("Premium-Schalter", () => {
  it("ist standardmäßig aus und speichert das Einschalten", async () => {
    const rufe = server(stand());
    render(<PremiumSchalter />);
    const schalter = await screen.findByRole("switch", { name: /Premium-Modelle wechseln/ });
    await waitFor(() => expect(schalter).not.toBeDisabled());
    expect(schalter).toHaveAttribute("aria-checked", "false");
    await userEvent.click(schalter);
    await waitFor(() => expect(schalter).toHaveAttribute("aria-checked", "true"));
    expect(rufe.find((r) => r.methode === "PUT")?.body).toEqual({ premiumErlaubt: true });
    expect(await screen.findByText(/Würde wechseln auf: openai:gpt-6.3-astra/)).toBeInTheDocument();
  });

  it("Anbieterwechsel ist aus, eigener Schalter, und die letzten Wechsel stehen darunter", async () => {
    const wechsel = [{ zeit: new Date().toISOString(), von: "local:llama-4", nach: "openai:gpt-6.3-astra", grund: "2 Runden in Folge gescheitert", anbieterGewechselt: true }];
    const rufe = server(stand({ premiumErlaubt: true }, { modellWechsel: wechsel }));
    render(<PremiumSchalter />);
    const fremd = await screen.findByRole("switch", { name: /anderen Anbieter/ });
    await waitFor(() => expect(fremd).not.toBeDisabled());
    expect(fremd).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/Letzte Modellwechsel \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/local:llama-4 → openai:gpt-6.3-astra \(anderer Anbieter\)/)).toBeInTheDocument();
    await userEvent.click(fremd);
    await waitFor(() => expect(rufe.find((r) => r.methode === "PUT")?.body).toEqual({ anbieterWechselErlaubt: true }));
    await waitFor(() => expect(fremd).toHaveAttribute("aria-checked", "true"));
  });

  it("ohne Premium-Freigabe gibt es keinen Anbieter-Schalter", async () => {
    server(stand());
    render(<PremiumSchalter />);
    await screen.findByRole("switch", { name: /Premium-Modelle wechseln/ });
    expect(screen.queryByRole("switch", { name: /anderen Anbieter/ })).toBeNull();
  });
});

describe("Herzschlag", () => {
  it("zeigt den aktiven Takt und speichert einen neuen", async () => {
    const rufe = server(stand());
    render(<HerzschlagEinstellung />);
    expect(await screen.findByRole("radio", { name: "4½ h" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Nächster Herzschlag:/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "30 min" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "30 min" })).toHaveAttribute("aria-checked", "true"));
    expect(rufe.find((r) => r.methode === "PUT")?.body).toEqual({ herzschlagMin: 30 });
    expect(screen.getByText("Automatische Aufwachpunkte")).toBeInTheDocument();
  });

  it("„Nur bei Anlass“ setzt den Ruhetakt auf 0", async () => {
    const rufe = server(stand());
    render(<HerzschlagEinstellung />);
    await userEvent.click(await screen.findByRole("radio", { name: "Nur bei Anlass" }));
    await waitFor(() => expect(rufe.some((r) => r.methode === "PUT" && (r.body as { ruhetaktMin?: number }).ruhetaktMin === 0)).toBe(true));
  });

  it("sperrt die Auswahl, wenn der Hoster den Takt per Variable festlegt", async () => {
    server(stand({}, { herzschlag: { minuten: 45, quelle: "variable" } }));
    render(<HerzschlagEinstellung />);
    expect(await screen.findByText(/LUKAS_AUTONOMY_INTERVAL_MIN/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "45 min" })).toBeDisabled();
  });

  it("erscheint auf Englisch, wenn die Sprache Englisch ist", async () => {
    server(stand());
    render(<SprachProvider start="en"><HerzschlagEinstellung /></SprachProvider>);
    expect(await screen.findByText("Heartbeat")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Only when something happens" })).toBeInTheDocument();
  });
});
