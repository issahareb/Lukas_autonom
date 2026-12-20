// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SprachProvider as LanguageProvider } from "@/lib/i18n";
import Diagnostics from "./diagnostics";

const saved = { time: "2025-01-03T22:17:45.123Z", scope: "chat", message: "Antwort vorzeitig beendet." };
const show = () => render(<LanguageProvider><Diagnostics /></LanguageProvider>);
const refresh = () => fireEvent.click(screen.getByTestId("button-refresh-debug-log"));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Diagnostics reports only what the log establishes", () => {
  it.each([
    { kind: "unexpected object", data: { error: "private details" } },
    { kind: "bad timestamp", data: [{ ...saved, time: "bad timestamp" }] },
    { kind: "bad entry", data: [saved, null] },
    { kind: "bad message", data: [{ ...saved, message: {} }] },
  ])("rejects $kind without reporting a clean log", async ({ data }) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(data)));
    show();
    expect(await screen.findByText("Das Fehlerprotokoll konnte nicht geladen werden.")).toBeInTheDocument();
    expect(screen.queryByText("Keine gespeicherten Fehler")).toBeNull();
    expect(screen.queryByText("private details")).toBeNull();
  });

  it("only a valid empty response renders the empty view", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json([])));
    show();
    expect(await screen.findByText("Keine gespeicherten Fehler")).toBeInTheDocument();
    expect(screen.queryByText(/Neustart/)).toBeNull();
  });

  it("shows a stale warning and retains the original entry if a refresh fails", async () => {
    localStorage.setItem("lukas_sprache", "en");
    const http = vi.fn().mockResolvedValueOnce(Response.json([saved]))
      .mockResolvedValueOnce(new Response("private error", { status: 500 }))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", http);
    show();
    const text = await screen.findByText(saved.message);
    expect(screen.getByText("Diagnostics")).toBeInTheDocument();
    expect(screen.getByText(/2025/)).toHaveAttribute("datetime", saved.time);
    refresh();
    expect(await screen.findByText(/entries shown may be out of date/)).toBeInTheDocument();
    expect(text).toBeInTheDocument();
    expect(screen.queryByText("private error")).toBeNull();
    refresh();
    expect(await screen.findByText("No recorded errors")).toBeInTheDocument();
    expect(screen.queryByText(saved.message)).toBeNull();
  });

  it("ignores an older response even when the transport ignores cancellation", async () => {
    let finish!: (res: Response) => void;
    const http = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json([saved]));
    vi.stubGlobal("fetch", http);
    show();
    refresh();
    await screen.findByText(saved.message);
    expect(http.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => finish(Response.json([])));
    expect(screen.getByText(saved.message)).toBeInTheDocument();
  });

  it("never overlaps slow polls, times out and releases a request on unmount", async () => {
    vi.useFakeTimers();
    const http = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener("abort", () => reject(new Error("stop")));
    }));
    vi.stubGlobal("fetch", http);
    const page = show();
    await act(async () => { await vi.advanceTimersByTimeAsync(11000); });
    expect(http).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(4500); });
    expect(screen.getByText("Das Fehlerprotokoll konnte nicht geladen werden.")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(5500); });
    expect(http).toHaveBeenCalledTimes(2);
    page.unmount();
    expect(http.mock.calls[1][1].signal!.aborted).toBe(true);
  });
});
