// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { KiVerbinden, type Zugang } from "./ki-verbinden";
import { Uebergabe } from "./uebergabe";
import { serverAttrappe } from "@/test/server-attrappe";
import { SprachProvider } from "@/lib/i18n";

const leer = (): Zugang[] => [
  { id: "openai", name: "OpenAI", verbunden: false, quelle: null, schluesselUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic (Claude)", verbunden: true, quelle: "hoster", schluesselUrl: "" },
  { id: "google", name: "Google (Gemini)", verbunden: false, quelle: null, schluesselUrl: "" },
  { id: "openrouter", name: "OpenRouter", verbunden: false, quelle: null, schluesselUrl: "" },
  { id: "endpunkt", name: "Eigener Endpunkt", verbunden: false, quelle: null, schluesselUrl: "" },
];
const vorlagen = [
  { id: "ollama", name: "Ollama", basisUrl: "http://127.0.0.1:11434/v1", schluessel: false, lokal: true },
  { id: "deepseek", name: "DeepSeek", basisUrl: "https://api.deepseek.com/v1", schluessel: true, schluesselUrl: "https://platform.deepseek.com" },
];

describe("KI verbinden", () => {
  it("zeigt verbundene Zugänge, prüft einen Schlüssel und meldet die Modellzahl", async () => {
    let zugaenge = leer();
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/ki/zugaenge" ) return { body: { zugaenge, vorlagen, tresor: true } };
      if (r.pfad === "/lukas/ki/zugaenge/openai" && r.methode === "PUT") {
        zugaenge = zugaenge.map((z) => z.id === "openai" ? { ...z, verbunden: true, quelle: "dashboard", art: "schluessel", hinweis: "••••7890" } : z);
        return { body: { zugaenge, vorlagen, tresor: true, modelle: 42 } };
      }
      return undefined;
    });
    const verbunden = vi.fn();
    render(<KiVerbinden onVerbunden={verbunden} />);
    expect(await screen.findByText("Anthropic (Claude)")).toBeInTheDocument();
    expect(screen.getByText("beim Hoster")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Anthropic \(Claude\) trennen/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /Eigener Schlüssel/ }));
    const feld = await screen.findByLabelText("API-Schlüssel");
    await userEvent.type(feld, "sk-ant-api03-falsch");
    expect(await screen.findByText(/Schlüssel von Anthropic aus/)).toBeInTheDocument();
    await userEvent.clear(feld);
    await userEvent.type(feld, "sk-proj-gut-1234567890");
    await userEvent.click(screen.getByRole("button", { name: /Prüfen & verbinden/ }));
    expect(await screen.findByText("OpenAI verbunden — 42 Modelle verfügbar.")).toBeInTheDocument();
    expect(rufe.find((r) => r.methode === "PUT")?.body).toEqual({ schluessel: "sk-proj-gut-1234567890" });
    expect(screen.getByText("••••7890")).toBeInTheDocument();
    await waitFor(() => expect(verbunden).toHaveBeenLastCalledWith(2));
  });

  it("findet lokale Modelle und verbindet sie ohne Schlüssel", async () => {
    let zugaenge = leer();
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/ki/zugaenge") return { body: { zugaenge, vorlagen, tresor: false } };
      if (r.pfad === "/lukas/ki/lokal") return { body: { gefunden: [{ id: "ollama", name: "Ollama", basisUrl: "http://127.0.0.1:11434/v1", modelle: ["qwen3:14b", "llama4:8b"] }] } };
      if (r.pfad === "/lukas/ki/zugaenge/endpunkt") {
        zugaenge = zugaenge.map((z) => z.id === "endpunkt" ? { ...z, name: "Ollama", verbunden: true, quelle: "dashboard", art: "lokal" } : z);
        return { body: { zugaenge, vorlagen, tresor: false, modelle: 2 } };
      }
      return undefined;
    });
    render(<KiVerbinden />);
    await userEvent.click(await screen.findByRole("tab", { name: /Lokal/ }));
    expect(await screen.findByText("qwen3:14b · llama4:8b")).toBeInTheDocument();
    // Der erste "Verbinden" gehoert zum Fund; der zweite (Formular, noch leer) ist gesperrt.
    const [fund, formular] = screen.getAllByRole("button", { name: /^Verbinden$/ });
    expect(formular).toBeDisabled();
    await userEvent.click(fund);
    expect(await screen.findByText("Ollama verbunden — 2 Modelle verfügbar.")).toBeInTheDocument();
    expect(rufe.find((r) => r.pfad === "/lukas/ki/zugaenge/endpunkt")?.body).toEqual({ basisUrl: "http://127.0.0.1:11434/v1", bezeichnung: "Ollama" });
  });

  it("öffnet die OpenRouter-Anmeldung mit PKCE und löst den Code beim Server ein", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/ki/zugaenge") return { body: { zugaenge: leer(), vorlagen, tresor: true } };
      if (r.pfad === "/lukas/ki/openrouter/code") return { body: { zugaenge: leer(), vorlagen, tresor: true, modelle: 300 } };
      return undefined;
    });
    const offen = vi.spyOn(window, "open").mockReturnValue({ closed: false } as Window);
    render(<KiVerbinden />);
    await userEvent.click(await screen.findByRole("button", { name: /Mit OpenRouter anmelden/ }));
    const url = new URL(String(offen.mock.calls[0][0]));
    expect(url.origin).toBe("https://openrouter.ai");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("callback_url")).toMatch(/oauth-rueckkehr\.html$/);
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { origin: location.origin, data: { lukasOauth: "openrouter", code: "abc123def456" } }));
    });
    expect(await screen.findByText("OpenRouter verbunden — 300 Modelle verfügbar.")).toBeInTheDocument();
    const einloesen = rufe.find((r) => r.pfad === "/lukas/ki/openrouter/code")!.body as { code: string; verifier: string };
    expect(einloesen.code).toBe("abc123def456");
    expect(einloesen.verifier).toMatch(/^[\w.~-]{64}$/);
  });

  it("ignoriert Nachrichten fremder Herkunft", async () => {
    const rufe = serverAttrappe((r) => (r.pfad === "/lukas/ki/zugaenge" ? { body: { zugaenge: leer(), vorlagen, tresor: true } } : undefined));
    vi.spyOn(window, "open").mockReturnValue({ closed: false } as Window);
    render(<KiVerbinden />);
    await userEvent.click(await screen.findByRole("button", { name: /Mit OpenRouter anmelden/ }));
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { origin: "https://boese.example", data: { lukasOauth: "openrouter", code: "x".repeat(20) } }));
    });
    expect(rufe.some((r) => r.pfad === "/lukas/ki/openrouter/code")).toBe(false);
  });
});

describe("Übergabe nach der Einrichtung", () => {
  it("spricht den Satz mit Namen und gibt danach den Blick frei", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ende = vi.fn();
    render(<Uebergabe vorname="Anna" onEnde={ende} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole("dialog").textContent).toMatch(/produktive Zeit miteinander haben, Anna\./);
    // in Schritten, damit React zwischen den Phasen rendert und neue Uhren stellt
    for (let i = 0; i < 9; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(ende).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("lässt sich mit Esc überspringen und spricht Englisch, wenn die Sprache Englisch ist", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ende = vi.fn();
    render(<SprachProvider start="en"><Uebergabe vorname="Ben" onEnde={ende} /></SprachProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole("dialog").textContent).toMatch(/productive time together, Ben\./);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    expect(ende).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
