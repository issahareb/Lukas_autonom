// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BusinessCall } from "./business-call";

const audio = vi.hoisted(() => ({ level: vi.fn(()=>0.5), play: vi.fn(()=>true), queued: vi.fn(()=>0), format: vi.fn(), close: vi.fn(), release: vi.fn() }));
vi.mock("@/lib/phone-audio", () => ({
  PhoneAudio: class { queuedMs = audio.queued; pegel = audio.level; play = audio.play; format = audio.format; close = audio.close; },
  activatePhonePlayback: () => audio.release,
}));
vi.mock("@/lib/i18n", () => {
  const translate = (s: string) => s;
  return { useT: () => translate };
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.removeItem("lukas_token"); });

function setup() {
  const context = { state: "running", onstatechange:null as null | (()=>void), resume: vi.fn(async () => {}) };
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
    await screen.findByText(/Audio paused/);
    expect(audio.play).not.toHaveBeenCalled();
    expect(audio.close).not.toHaveBeenCalled();
    context.resume.mockImplementationOnce(async () => { context.state = "running"; });
    fireEvent.click(screen.getByRole("button", {name:"Resume live audio"}));
    await waitFor(()=>expect(screen.queryByText(/Audio paused/)).toBeNull());
    send(JSON.stringify(frame) + "\n");
    await screen.findByText(/Audio signal received/);
    expect(request).toHaveBeenCalledOnce();
    click();
    expect(context.onstatechange).toBeNull();
    return;
  } else send(JSON.stringify({ type: "end", reason }) + "\n");
  if (reason === "expired") await screen.findByText(/Time expired/);
  else if (reason === "limit") await screen.findByText(/Private call ended/);
  else if (reason === "denied") await screen.findByText(/Another reception/);
  else await error();
  expect(audio.release).toHaveBeenCalledOnce();
  expect(request.mock.calls.length).toBeLessThanOrEqual(1);
});
it("cannot overwrite a later session when stopped during the last playback buffer", async () => {
  const { click, send } = setup();
  click();
  audio.queued.mockReturnValueOnce(390);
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
  send('{"type":"end","reason":"done"}\n');
  await screen.findByText(/silent or very quiet/);
});

it("keeps live reception out of the way from recording start through cancellation", async () => {
  const { request, click, view } = setup();
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  click();
  await error();
  const live = () => screen.queryByRole("button", { name: /Listen once/ });
  // The page asks again every few seconds. On a slow machine that question may come before the click.
  request.mockImplementation(async (_url, { method }) => method === "GET"
    ? Response.json({state:"waiting"}, {status:202}) : new Response(null, {status: method === "POST" ? 202 : 204}));
  fireEvent.click(screen.getByRole("button", {name:"Save announcement"}));
  expect(live()).toBeNull();
  expect(screen.queryByText(/unavailable or interrupted/)).toBeNull();
  await screen.findByText(/Recording ready/);
  expect(live()).toBeNull();
  expect(screen.getAllByRole("status")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", {name:"Stop and delete"}));
  await screen.findByText(/audio deleted/);
  expect(live()).toBeTruthy();
  expect(request.mock.calls.slice(1).map(([url, opts]) => [url, opts.method]).filter((call, n, all) => call[1] !== all[n - 1]?.[1])).toEqual(
    ["POST", "GET", "DELETE"].map(method => ["/api/lukas/telefon/business-call/replay", method]));
  view.unmount();
});

it("waits for queued audio at hangup and backs off on bursts", async () => {
  vi.useFakeTimers();
  try {
    const { click, send } = setup();
    click();
    audio.queued.mockReturnValueOnce(700).mockReturnValueOnce(590);
    await act(async () => send(JSON.stringify(frame) + '\n{"type":"end","reason":"done"}\n'));
    await act(async () => { await vi.advanceTimersByTimeAsync(399); });
    expect(audio.play).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(audio.play).toHaveBeenCalledOnce();
    expect(audio.close).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(271); });
    expect(audio.close).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});
it("resumes a suspended context on return without another POST or leaking a listener", async () => {
  const { click, context, request } = setup();
  click();
  await waitFor(()=>expect(request).toHaveBeenCalledOnce());
  context.state = "interrupted";
  act(()=>context.onstatechange!());
  context.resume.mockRejectedValueOnce(Error("tap required"));
  await act(async()=>fireEvent(window,new Event("pageshow")));
  expect(screen.getByText(/Audio paused/)).toBeTruthy();
  context.resume.mockImplementationOnce(async()=>{ context.state = "running"; });
  await act(async()=>fireEvent(document,new Event("visibilitychange")));
  expect(screen.queryByText(/Audio paused/)).toBeNull();
  click();
  context.state = "interrupted";
  fireEvent(document,new Event("visibilitychange"));
  expect(context.resume).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenCalledOnce();
});

it("ignores an old conflict response after the user stops the live receiver", async () => {
  const { click, request } = setup();
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  click();
  await waitFor(()=>expect(request).toHaveBeenCalledOnce());
  click();
  await act(async()=>response.resolve(new Response(null,{status:409})));
  expect(screen.queryByRole("status")).toBeNull();
});
it("does not schedule an old burst after stop", async () => {
  vi.useFakeTimers();
  try {
    const { click, send } = setup();
    click();
    audio.queued.mockReturnValueOnce(810);
    await act(async()=>send(JSON.stringify(frame)+"\n"));
    click();
    await act(async()=>{ await vi.advanceTimersByTimeAsync(600); });
    expect(audio.play).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  } finally { vi.useRealTimers(); }
});

it.each([true,false])("tests the same decoder without arming, fetching or using a token (%s)", async ok => {
  const {request} = setup();
  localStorage.removeItem("lukas_token");
  audio.play.mockReturnValueOnce(ok);
  fireEvent.click(screen.getByRole("button",{name:"Test live audio without a call"}));
  await screen.findByText(ok ? /Sound test finished/ : /Could not start the test tone/);
  expect(request).not.toHaveBeenCalled();
  expect(audio.format).toHaveBeenCalledWith("PCMU","test");
  expect(audio.play).toHaveBeenCalledOnce();
  expect(audio.close).toHaveBeenCalledOnce();
  expect(audio.release).toHaveBeenCalledOnce();
});
