// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Model selection in the settings. It becomes more expensive if the choice is sent incorrectly
 * (Lukas runs on a different model than shown), if an unconnected provider appears as connected, or
 * if a variable-set task in the dashboard seems to be convertible.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ModelSelection } from "./model-selection";
import { serverMock } from "@/test/mock-server";

const provider = [
  { id: "openai", name: "OpenAI", verbunden: true, schluessel: "AI_INTEGRATIONS_OPENAI_API_KEY", modelle: [{ id: "gpt-6.3-luna", name: "gpt-6.3-luna" }, { id: "gpt-6.3-astra", name: "gpt-6.3-astra" }] },
  { id: "anthropic", name: "Anthropic (Claude)", verbunden: true, schluessel: "ANTHROPIC_API_KEY", modelle: [{ id: "claude-opus-5", name: "Claude Opus 5" }] },
  { id: "google", name: "Google (Gemini)", verbunden: false, schluessel: "GEMINI_API_KEY", modelle: [] },
];
const slots = [
  { platz: "haupt" },
  { platz: "fast", gilt: "openai:gpt-6-luna", quelle: "standard", aktiv: "openai:gpt-6-luna" },
  { platz: "code", gilt: "openai:gpt-6.1-sol", quelle: "variable", aktiv: "openai:gpt-6.1-sol" },
];

describe("Modellwahl", () => {
  it.each([["global", "Global"], ["europe", "Europa"], ["local", "Nur lokaler Server"]])(
    "displays server routing mode %s", async (inferenceMode, label) => {
      serverMock(() => ({ body: { inferenceMode, anbieter: [], wahl: {}, plaetze: slots } }));
      render(<ModelSelection />);
      expect((await screen.findByRole("status")).textContent).toContain(label);
    },
  );
  it("shows connected and missing providers with the name of the variable", async () => {
    serverMock((r) => r.pfad === "/lukas/modelle" ? { body: { anbieter: provider, wahl: {}, plaetze: slots } } : undefined);
    render(<ModelSelection />);
    expect(await screen.findByText("Anthropic (Claude)")).toBeTruthy();
    expect(screen.getByText(/GEMINI_API_KEY fehlt/)).toBeTruthy();
    expect(document.querySelectorAll("#lukas-modelle option").length).toBe(3);
  });

  it("stores the main model and task exactly as they are entered", async () => {
    const calls = serverMock((r) => {
      if (r.pfad.startsWith("/lukas/modelle")) return { body: { anbieter: provider, wahl: {}, plaetze: slots } };
      if (r.pfad === "/lukas/modellwahl") return { body: { wahl: (r.body as { wahl: unknown }).wahl, plaetze: slots } };
      return undefined;
    });
    const user = userEvent.setup();
    render(<ModelSelection />);
    await user.type(await screen.findByLabelText("Hauptmodell"), "anthropic:claude-opus-5");
    await user.click(screen.getByRole("button", { name: /einzelne Aufgaben/ }));
    await user.type(screen.getByLabelText("Modell für Schnelle Antworten"), "openai:gpt-6.3-luna");
    await user.click(screen.getByRole("button", { name: /Modelle speichern/ }));
    await waitFor(() => expect(calls.some((r) => r.pfad === "/lukas/modellwahl")).toBe(true));
    const put = calls.find((r) => r.pfad === "/lukas/modellwahl")!;
    expect(put.methode).toBe("PUT");
    expect(put.body).toEqual({ wahl: { haupt: "anthropic:claude-opus-5", fast: "openai:gpt-6.3-luna" } });
    expect(await screen.findByText(/Gespeichert/)).toBeTruthy();
  });

  it("blocks variable tasks and invalid information", async () => {
    serverMock((r) => r.pfad === "/lukas/modelle" ? { body: { anbieter: provider, wahl: {}, plaetze: slots } } : undefined);
    const user = userEvent.setup();
    render(<ModelSelection />);
    await user.click(await screen.findByRole("button", { name: /einzelne Aufgaben/ }));
    expect((screen.getByLabelText("Modell für Code") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/Per Variable beim Hoster festgelegt/)).toBeTruthy();
    await user.type(screen.getByLabelText("Hauptmodell"), "claude ohne anbieter");
    expect((screen.getByRole("button", { name: /Modelle speichern/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("remains operable if the server does not deliver anything useful", async () => {
    serverMock(() => ({ body: {} }));
    render(<ModelSelection />);
    expect(await screen.findByLabelText("Hauptmodell")).toBeTruthy();
  });
});
