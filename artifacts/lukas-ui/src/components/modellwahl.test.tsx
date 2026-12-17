// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Modellwahl in den Einstellungen.
 *
 * Teuer wird es, wenn die Wahl falsch verschickt wird (Lukas laeuft dann auf
 * einem anderen Modell als angezeigt), wenn ein nicht verbundener Anbieter
 * als verbunden erscheint, oder wenn eine per Variable festgelegte Aufgabe im
 * Dashboard scheinbar umstellbar ist.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Modellwahl } from "./modellwahl";
import { serverAttrappe } from "@/test/server-attrappe";

const anbieter = [
  { id: "openai", name: "OpenAI", verbunden: true, schluessel: "AI_INTEGRATIONS_OPENAI_API_KEY", modelle: [{ id: "gpt-6.3-luna", name: "gpt-6.3-luna" }, { id: "gpt-6.3-astra", name: "gpt-6.3-astra" }] },
  { id: "anthropic", name: "Anthropic (Claude)", verbunden: true, schluessel: "ANTHROPIC_API_KEY", modelle: [{ id: "claude-opus-5", name: "Claude Opus 5" }] },
  { id: "google", name: "Google (Gemini)", verbunden: false, schluessel: "GEMINI_API_KEY", modelle: [] },
];
const plaetze = [
  { platz: "haupt" },
  { platz: "fast", gilt: "openai:gpt-6-luna", quelle: "standard", aktiv: "openai:gpt-6-luna" },
  { platz: "code", gilt: "openai:gpt-6.1-sol", quelle: "variable", aktiv: "openai:gpt-6.1-sol" },
];

describe("Modellwahl", () => {
  it("zeigt verbundene und fehlende Anbieter mit dem Namen der Variable", async () => {
    serverAttrappe((r) => r.pfad === "/lukas/modelle" ? { body: { anbieter, wahl: {}, plaetze } } : undefined);
    render(<Modellwahl />);
    expect(await screen.findByText("Anthropic (Claude)")).toBeTruthy();
    expect(screen.getByText(/GEMINI_API_KEY fehlt/)).toBeTruthy();
    expect(document.querySelectorAll("#lukas-modelle option").length).toBe(3);
  });

  it("speichert Hauptmodell und Aufgabe genau so, wie sie eingetragen sind", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad.startsWith("/lukas/modelle")) return { body: { anbieter, wahl: {}, plaetze } };
      if (r.pfad === "/lukas/modellwahl") return { body: { wahl: (r.body as { wahl: unknown }).wahl, plaetze } };
      return undefined;
    });
    const user = userEvent.setup();
    render(<Modellwahl />);
    await user.type(await screen.findByLabelText("Hauptmodell"), "anthropic:claude-opus-5");
    await user.click(screen.getByRole("button", { name: /einzelne Aufgaben/ }));
    await user.type(screen.getByLabelText("Modell für Schnelle Antworten"), "openai:gpt-6.3-luna");
    await user.click(screen.getByRole("button", { name: /Modelle speichern/ }));
    await waitFor(() => expect(rufe.some((r) => r.pfad === "/lukas/modellwahl")).toBe(true));
    const put = rufe.find((r) => r.pfad === "/lukas/modellwahl")!;
    expect(put.methode).toBe("PUT");
    expect(put.body).toEqual({ wahl: { haupt: "anthropic:claude-opus-5", fast: "openai:gpt-6.3-luna" } });
    expect(await screen.findByText(/Gespeichert/)).toBeTruthy();
  });

  it("sperrt Aufgaben, die per Variable festgelegt sind, und ungültige Angaben", async () => {
    serverAttrappe((r) => r.pfad === "/lukas/modelle" ? { body: { anbieter, wahl: {}, plaetze } } : undefined);
    const user = userEvent.setup();
    render(<Modellwahl />);
    await user.click(await screen.findByRole("button", { name: /einzelne Aufgaben/ }));
    expect((screen.getByLabelText("Modell für Code") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/Per Variable beim Hoster festgelegt/)).toBeTruthy();
    await user.type(screen.getByLabelText("Hauptmodell"), "claude ohne anbieter");
    expect((screen.getByRole("button", { name: /Modelle speichern/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("bleibt bedienbar, wenn der Server nichts Brauchbares liefert", async () => {
    serverAttrappe(() => ({ body: {} }));
    render(<Modellwahl />);
    expect(await screen.findByLabelText("Hauptmodell")).toBeTruthy();
  });
});
