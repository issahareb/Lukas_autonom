// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BusinessCall } from "./business-call";

const audio = vi.hoisted(() => ({ level: vi.fn(()=>0.5), play: vi.fn(), format: vi.fn(), close: vi.fn(), release: vi.fn() }));
vi.mock("@/lib/phone-audio", () => ({
  PhoneAudio: class { pegel = audio.level; play = audio.play; format = audio.format; close = audio.close; },
  activatePhonePlayback: () => audio.release,
}));
vi.mock("@/lib/i18n", () => ({ useT: () => (s: string) => s }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.removeItem("lukas_token"); });

function setup() {
  const context = { state: "running", resume: vi.fn(async () => {}) };
  vi.stubGlobal("AudioContext", class { constructor() { return context; } });
  localStorage.setItem("lukas_token", "only-owner");
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({ start(c) { stream = c; } }));
  const request = vi.fn(async (_url: string, _options: RequestInit) => response);
  vi.stubGlobal("fetch", request);
  const view = render(<BusinessCall />);
  const click = () => fireEvent.click(screen.getByRole("button", { name: /Listen once|End private/ }));
  const send = (s: string) => stream.enqueue(new TextEncoder().encode(s));
  return { request, click, view, context, send, stream };
}
const frame = { type: "audio", payload: "AAAA", track: "inbound", timestamp: 0, streamId: "private", chunk: 1 };
const error = () => screen.findByText(/unavailable or interrupted/);

it("uses an explicit tap, private POST, partial frames and original audio only", async () => {
  const { request, click, send } = setup();
  expect(request).not.toHaveBeenCalled();
  click();
  send('{"type":"ping"}\n{"ty');
  send('pe":"ready"}\n');
  await screen.findByText(/Ready for 90/);
  expect(request).toHaveBeenCalledWith("/api/lukas/telefon/business-call", {
    method: "POST", cache: "no-store", signal: expect.anything(), headers: { Authorization: "Bearer only-owner" },
  });
  send('{"type":"format","codec":"PCMU","streamId":"private"}\n' + JSON.stringify(frame) + "\n");
  await screen.findByText(/Audio signal received/);
  expect(audio.format).toHaveBeenCalledWith("PCMU", "private");
  expect(audio.play).toHaveBeenCalledWith(frame);
  send('{"type":"end","reason":"done"}\n');
  await screen.findByText(/Private call ended/);
  expect(audio.close).toHaveBeenCalledOnce();
  expect(audio.release).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});
it.each(["stop", "hide", "unmount"])("cancels on %s and ignores late frames", async action => {
  const { request, click, view, send } = setup();
  click();
  send('{"type":"ready"}\n');
  await screen.findByText(/Ready for 90/);
  if (action === "stop") click();
  if (action === "hide") fireEvent(window, new Event("pagehide"));
  if (action === "unmount") view.unmount();
  expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
  await act(async () => send(JSON.stringify(frame) + "\n"));
  expect(audio.play).not.toHaveBeenCalled();
  expect(audio.close).toHaveBeenCalledOnce();
  expect(screen.queryByRole("status")).toBeNull();
});
it.each(["expired", "limit", "error", "interrupted", "denied", "empty", "no token", "suspended", "interruption", "cancel"])("handles %s without automatic retries", async reason => {
  const { context, click, send, request, stream } = setup();
  if (reason === "no token") localStorage.removeItem("lukas_token");
  if (reason === "suspended") context.state = "suspended";
  if (reason === "denied") request.mockResolvedValue(new Response(null, { status: 409 }));
  if (reason === "empty") request.mockResolvedValue(new Response(null));
  if (reason === "limit") {
    vi.stubGlobal("webkitAudioContext", window.AudioContext);
    vi.stubGlobal("AudioContext", undefined);
  }
  click();
  if (reason === "cancel") {
    click();
    await act(async () => {});
    expect(request).not.toHaveBeenCalled();
    return;
  }
  if (reason === "interrupted") stream.close();
  else if (reason === "interruption") {
    await waitFor(() => expect(request).toHaveBeenCalled());
    context.state = "interrupted";
    send(JSON.stringify(frame) + "\n");
  } else send(JSON.stringify({ type: "end", reason }) + "\n");
  if (reason === "expired") await screen.findByText(/Time expired/);
  else if (reason === "limit") await screen.findByText(/Private call ended/);
  else await error();
  expect(audio.release).toHaveBeenCalledOnce();
  expect(request.mock.calls.length).toBeLessThanOrEqual(1);
});
it("cannot overwrite a later session when stopped during the last playback buffer", async () => {
  const { click, send } = setup();
  click();
  send('{"type":"ready"}\n{"type":"end","reason":"done"}\n');
  await screen.findByText(/Ready for 90/);
  click();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
  expect(screen.queryByRole("status")).toBeNull();
});

it("distinguishes a connected stream from a signal",async()=>{
  const { click, send } = setup();
  audio.level.mockReturnValueOnce(0);
  click();
  send('{"type":"format","codec":"PCMU","streamId":"private"}\n' + JSON.stringify(frame) + "\n");
  await screen.findByText(/Connected. Waiting for audio/);
  expect(screen.queryByText(/Audio signal received/)).toBeNull();
  click();
});
