// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { KiVerbinden as AiConnect, type Zugang as Access } from "./connect-ai";
import { Uebergabe as Handover } from "./handover";
import { serverAttrappe as serverMock } from "@/test/mock-server";
import { SprachProvider as LanguageProvider } from "@/lib/i18n";

const leer = (): Access[] => [
  { id: "openai", name: "OpenAI", verbunden: false, quelle: null, schluesselUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic (Claude)", verbunden: true, quelle: "hoster", schluesselUrl: "" },
  { id: "google", name: "Google (Gemini)", verbunden: false, quelle: null, schluesselUrl: "" },
  { id: "openrouter", name: "OpenRouter", verbunden: false, quelle: null, schluesselUrl: "" },
  { id: "endpunkt", name: "Eigener Endpunkt", verbunden: false, quelle: null, schluesselUrl: "" },
];
const templates = [
  { id: "ollama", name: "Ollama", basisUrl: "http://127.0.0.1:11434/v1", schluessel: false, lokal: true },
  { id: "deepseek", name: "DeepSeek", basisUrl: "https://api.deepseek.com/v1", schluessel: true, schluesselUrl: "https://platform.deepseek.com" },
];

describe("Connecting AI", () => {
  it("Shows connected accesses, checks a key and reports the model number", async () => {
    let credentials = leer();
    const callsValue = serverMock((r) => {
      if (r.pfad === "/lukas/ki/zugaenge" ) return { body: { zugaenge: credentials, vorlagen: templates, tresor: true } };
      if (r.pfad === "/lukas/ki/zugaenge/openai" && r.methode === "PUT") {
        credentials = credentials.map((z) => z.id === "openai" ? { ...z, verbunden: true, quelle: "dashboard", art: "schluessel", hinweis: "••••7890" } : z);
        return { body: { zugaenge: credentials, vorlagen: templates, tresor: true, modelle: 42 } };
      }
      return undefined;
    });
    const connected = vi.fn();
    render(<AiConnect onVerbunden={connected} />);
    expect(await screen.findByText("Anthropic (Claude)")).toBeInTheDocument();
    expect(screen.getByText("beim Hoster")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Anthropic \(Claude\) trennen/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /Eigener Schlüssel/ }));
    const field = await screen.findByLabelText("API-Schlüssel");
    await userEvent.type(field, "sk-ant-api03-falsch");
    expect(await screen.findByText(/Schlüssel von Anthropic aus/)).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "sk-proj-gut-1234567890");
    await userEvent.click(screen.getByRole("button", { name: /Prüfen & verbinden/ }));
    expect(await screen.findByText("OpenAI verbunden — 42 Modelle verfügbar.")).toBeInTheDocument();
    expect(callsValue.find((r) => r.methode === "PUT")?.body).toEqual({ schluessel: "sk-proj-gut-1234567890" });
    expect(screen.getByText("••••7890")).toBeInTheDocument();
    await waitFor(() => expect(connected).toHaveBeenLastCalledWith(2));
  });

  it("finds local models and connects them without a key", async () => {
    let credentials = leer();
    const callsValue = serverMock((r) => {
      if (r.pfad === "/lukas/ki/zugaenge") return { body: { zugaenge: credentials, vorlagen: templates, tresor: false } };
      if (r.pfad === "/lukas/ki/lokal") return { body: { gefunden: [{ id: "ollama", name: "Ollama", basisUrl: "http://127.0.0.1:11434/v1", modelle: ["qwen3:14b", "llama4:8b"] }] } };
      if (r.pfad === "/lukas/ki/zugaenge/endpunkt") {
        credentials = credentials.map((z) => z.id === "endpunkt" ? { ...z, name: "Ollama", verbunden: true, quelle: "dashboard", art: "lokal" } : z);
        return { body: { zugaenge: credentials, vorlagen: templates, tresor: false, modelle: 2 } };
      }
      return undefined;
    });
    render(<AiConnect />);
    await userEvent.click(await screen.findByRole("tab", { name: /Lokal/ }));
    expect(await screen.findByText("qwen3:14b · llama4:8b")).toBeInTheDocument();
    // The first "connect" belongs to the find; the second (form, still empty) is blocked.
    const [fund, form] = screen.getAllByRole("button", { name: /^Verbinden$/ });
    expect(form).toBeDisabled();
    await userEvent.click(fund);
    expect(await screen.findByText("Ollama verbunden — 2 Modelle verfügbar.")).toBeInTheDocument();
    expect(callsValue.find((r) => r.pfad === "/lukas/ki/zugaenge/endpunkt")?.body).toEqual({ basisUrl: "http://127.0.0.1:11434/v1", bezeichnung: "Ollama" });
  });

  it("opens the OpenRouter login with PKCE and redeems the code at the server", async () => {
    const callsValue = serverMock((r) => {
      if (r.pfad === "/lukas/ki/zugaenge") return { body: { zugaenge: leer(), vorlagen: templates, tresor: true } };
      if (r.pfad === "/lukas/ki/openrouter/code") return { body: { zugaenge: leer(), vorlagen: templates, tresor: true, modelle: 300 } };
      return undefined;
    });
    const pending = vi.spyOn(window, "open").mockReturnValue({ closed: false } as Window);
    render(<AiConnect />);
    await userEvent.click(await screen.findByRole("button", { name: /Mit OpenRouter anmelden/ }));
    // The browser finishes the asynchronous challenge before opening the popup.
    await waitFor(() => expect(pending).toHaveBeenCalledTimes(1));
    const url = new URL(String(pending.mock.calls[0][0]));
    expect(url.origin).toBe("https://openrouter.ai");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("callback_url")).toMatch(/oauth-return\.html$/);
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { origin: location.origin, data: { lukasOauth: "openrouter", code: "abc123def456" } }));
    });
    expect(await screen.findByText("OpenRouter verbunden — 300 Modelle verfügbar.")).toBeInTheDocument();
    const redeem = callsValue.find((r) => r.pfad === "/lukas/ki/openrouter/code")!.body as { code: string; verifier: string };
    expect(redeem.code).toBe("abc123def456");
    expect(redeem.verifier).toMatch(/^[\w.~-]{64}$/);
  });

  it("offers a manual request and local instructions without connecting or sending a key", async () => {
    const calls = serverMock(r => r.pfad === "/lukas/ki/lokal" ? { body: { gefunden: [] } }
      : { body: { zugaenge: leer(), vorlagen: templates, tresor: true } });
    render(<AiConnect />);
    await userEvent.click(screen.getByText("Hosting bei Hareb Digital anfragen"));
    expect(screen.getByRole("link", { name: /E-Mail-Entwurf/ })).toHaveAttribute("href", expect.stringMatching(/^mailto:kontakt@hareb[.]digital/));
    await userEvent.click(screen.getByRole("tab", { name: /Lokal/ }));
    expect(await screen.findByText("ollama pull qwen3:4b")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("ollama pull qwen3:4b").closest("details")).toHaveAttribute("open"));
    expect(calls.some(r => r.methode === "PUT")).toBe(false);
  });

  it("clears a pasted key when switching providers and changes the instructions", async () => {
    serverMock(() => ({ body: { zugaenge: leer(), vorlagen: templates, tresor: true } }));
    render(<AiConnect />);
    await userEvent.click(screen.getByRole("tab", { name: /Eigener Schlüssel/ }));
    await userEvent.type(await screen.findByLabelText("API-Schlüssel"), "sk-fixture");
    await userEvent.click(screen.getByRole("radio", { name: "Google" }));
    expect(screen.getByLabelText("API-Schlüssel")).toHaveValue("");
    expect(screen.getByText(/In Google AI Studio/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Prüfen & verbinden/ })).toBeDisabled();
  });

  it("ignores messages of foreign origin", async () => {
    const callsValue = serverMock((r) => (r.pfad === "/lukas/ki/zugaenge" ? { body: { zugaenge: leer(), vorlagen: templates, tresor: true } } : undefined));
    vi.spyOn(window, "open").mockReturnValue({ closed: false } as Window);
    render(<AiConnect />);
    await userEvent.click(await screen.findByRole("button", { name: /Mit OpenRouter anmelden/ }));
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { origin: "https://boese.example", data: { lukasOauth: "openrouter", code: "x".repeat(20) } }));
    });
    expect(callsValue.some((r) => r.pfad === "/lukas/ki/openrouter/code")).toBe(false);
  });
});

describe("Transfer after establishment", () => {
  it("speaks the sentence by name and then gives the view", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const end = vi.fn();
    render(<Handover vorname="Anna" onEnde={end} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole("dialog").textContent).toMatch(/produktive Zeit miteinander haben, Anna\./);
    // in steps so that React renders between the phases and introduces new clocks
    for (let i = 0; i < 9; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(end).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("skips with Esc and speaks English if the language is English", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const end = vi.fn();
    render(<LanguageProvider start="en"><Handover vorname="Ben" onEnde={end} /></LanguageProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole("dialog").textContent).toMatch(/productive time together, Ben\./);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    expect(end).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
