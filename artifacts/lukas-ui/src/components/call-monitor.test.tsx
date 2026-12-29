// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { LiveMonitor } from "./call-monitor";
import { activatePhonePlayback, decodePhoneAudio, PhoneAudio } from "@/lib/phone-audio";

function audioFixture() {
  const order: string[] = [], sources: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  class Context {
    currentTime = 10; state = "suspended"; sampleRate = 48000; destination = {}; onstatechange = null;
    resume = vi.fn(async () => { order.push("resume"); this.state = "running"; });
    close = vi.fn(async () => { this.state = "closed"; });
    createGain = () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() });
    createBuffer = (_channels: number, length: number, rate: number) => ({ length, sampleRate: rate, copyToChannel: vi.fn() });
    createBufferSource = () => {
      const source = { buffer: null, start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), onended: null };
      sources.push(source); return source;
    };
  }
  vi.stubGlobal("AudioContext", Context);
  return { order, sources, Context };
}
it("decodes known G.711 samples and mixes both tracks on the same timeline without duplicates", async () => {
  expect(Array.from(decodePhoneAudio(btoa(String.fromCharCode(255, 127, 0, 128)), "PCMU"))).toEqual([0, -0, -32124 / 32768, 32124 / 32768]);
  expect(Array.from(decodePhoneAudio(btoa(String.fromCharCode(213, 85, 170, 42)), "PCMA"))).toEqual([8 / 32768, -8 / 32768, 32256 / 32768, -32256 / 32768]);
  const { Context, sources } = audioFixture(); const context = new Context(); await context.resume();
  const player = new PhoneAudio(context as unknown as AudioContext);
  player.format("PCMU", "stream");
  const frame = { streamId: "stream", track: "inbound", chunk: 1, timestamp: 200, payload: btoa("\xff".repeat(160)) };
  player.play(frame); player.play({ ...frame, track: "outbound" }); player.play(frame);
  expect(player.pegel()).toBe(0);
  expect(sources).toHaveLength(2);
  expect(sources[0].start.mock.calls[0][0]).toBeCloseTo(10.18);
  expect(sources[0].start.mock.calls).toEqual(sources[1].start.mock.calls);
  player.close(); expect(sources.every(s => s.stop.mock.calls.length === 1)).toBe(true); expect(context.close).toHaveBeenCalled();
});
it("unlocks iPhone audio on tap, uses bearer auth, receives audio and stops without hanging up the call", async () => {
  const { order, sources } = audioFixture();
  let sessionType = "auto";
  const audioSession = { get type() { return sessionType; }, set type(value) { sessionType = value; order.push(value); } };
  Object.defineProperty(navigator, "audioSession", { configurable: true, value: audioSession });
  localStorage.setItem("lukas_token", "test-owner");
  let socket: { onmessage?: (event: { data: string }) => void; onclose?: () => void; close: ReturnType<typeof vi.fn> };
  vi.stubGlobal("WebSocket", class {
    onmessage?: (event: { data: string }) => void; onclose?: () => void;
    close = vi.fn(() => this.onclose?.());
    constructor(public url: URL) { socket = this; }
  });
  const requests: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    order.push("fetch"); requests.push({ url, init });
    return Response.json({ ticket: "one-use-ticket" });
  });
  render(<LiveMonitor id={9} aktiv zustimmung />);
  expect(requests).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "Live mithören" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(order).toEqual(["playback", "resume", "fetch"]);
  expect(requests[0].url).toBe("/api/lukas/telefon/anrufe/9/live-ticket");
  expect(requests[0].init.headers).toEqual({ Authorization: "Bearer test-owner" });
  const emit = (data: unknown) => socket.onmessage?.({ data: JSON.stringify(data) });
  await act(async () => {
    emit({ type: "format", codec: "PCMU", streamId: "stream" });
    emit({ type: "audio", streamId: "stream", track: "inbound", chunk: 1, timestamp: 0, payload: btoa("\xaa".repeat(160)) });
  });
  expect(await screen.findByText(/Gesprächsaudio empfangen/)).toBeVisible();
  await waitFor(() => expect(Number(screen.getByRole("progressbar", { name: "Audiopegel" }).getAttribute("value"))).toBeGreaterThan(0));
  expect(sources).toHaveLength(2); // unlock + decoded media
  await userEvent.click(screen.getByRole("button", { name: "Mithören stoppen" }));
  expect(requests[0].init.signal?.aborted).toBe(true);
  expect(requests).toHaveLength(1); // no hangup request
  expect(screen.getByText(/Telefonat läuft weiter/)).toBeVisible();
  expect(sessionType).toBe("auto");
  Reflect.deleteProperty(navigator, "audioSession");
});
it("keeps media playback active until the last listener stops and preserves microphone sessions", () => {
  const audioSession = { type: "ambient" };
  Object.defineProperty(navigator, "audioSession", { configurable: true, value: audioSession });
  const first = activatePhonePlayback(), second = activatePhonePlayback();
  expect(audioSession.type).toBe("playback"); first(); first();
  expect(audioSession.type).toBe("playback"); second();
  expect(audioSession.type).toBe("ambient");
  audioSession.type = "play-and-record";
  const recording = activatePhonePlayback();
  expect(audioSession.type).toBe("play-and-record"); recording();
  expect(audioSession.type).toBe("play-and-record");
  Reflect.deleteProperty(navigator, "audioSession");
});
it("hides playback for missing prior consent and finished calls", () => {
  const { rerender } = render(<LiveMonitor id={1} aktiv zustimmung={false} />);
  expect(screen.queryByRole("button", { name: "Live mithören" })).toBeNull();
  rerender(<LiveMonitor id={1} aktiv={false} zustimmung />);
  expect(screen.queryByRole("button", { name: "Live mithören" })).toBeNull();
});
it("shows provider refusal without pretending that audio is playing", async () => {
  audioFixture();
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "Zustimmung fehlt." }), { status: 409 }));
  render(<LiveMonitor id={1} aktiv zustimmung />);
  await userEvent.click(screen.getByRole("button", { name: "Live mithören" }));
  expect(await screen.findByText("Zustimmung fehlt.")).toBeVisible();
  expect(screen.queryByText(/Gesprächsaudio empfangen/)).toBeNull();
});

it("drops late old frames on either track without flushing fresh audio", async () => {
  const { Context, sources } = audioFixture(); const context = new Context(); await context.resume();
  const player = new PhoneAudio(context as unknown as AudioContext);
  player.format("PCMU", "stream");
  const frame = { streamId: "stream", track: "inbound", chunk: 1, timestamp: 1000, payload: btoa("\xff".repeat(160)) };
  expect(player.play(frame)).toBe(true);
  context.currentTime = 10.45;
  expect(player.play({ ...frame, chunk: 21, timestamp: 1400 })).toBe(true);
  expect(player.play({ ...frame, chunk: 2, timestamp: 1020 })).toBe(false);
  expect(player.play({ ...frame, track: "outbound" })).toBe(false);
  expect(sources).toHaveLength(2);
  expect(sources.every(source => source.stop.mock.calls.length === 0)).toBe(true);
  context.currentTime = 10.47;
  expect(player.play({ ...frame, chunk: 22, timestamp: 1420 })).toBe(true);
  expect(sources[2].start.mock.calls[0][0]).toBeCloseTo(10.60);
  player.close();
});
it("keeps timely out-of-order frames and interleaved tracks on the shared timeline", async () => {
  const { Context, sources } = audioFixture(); const context = new Context(); await context.resume();
  const player = new PhoneAudio(context as unknown as AudioContext);
  player.format("PCMU", "stream");
  const frame = { streamId: "stream", track: "inbound", chunk: 21, timestamp: 1400, payload: btoa("\xff".repeat(160)) };
  expect(player.play(frame)).toBe(true);
  expect(player.play({ ...frame, track: "outbound", chunk: 1, timestamp: 1320 })).toBe(true);
  expect(player.play({ ...frame, chunk: 20, timestamp: 1380 })).toBe(true);
  expect(sources[0].start.mock.calls[0][0]).toBeCloseTo(10.18);
  expect(sources[1].start.mock.calls[0][0]).toBeCloseTo(10.10);
  expect(sources[2].start.mock.calls[0][0]).toBeCloseTo(10.16);
  expect(sources.every(source => source.stop.mock.calls.length === 0)).toBe(true);
  player.close();
});
it("recovers forward backlog and resets timestamp history for a new stream", async () => {
  const { Context, sources } = audioFixture(); const context = new Context(); await context.resume();
  const player = new PhoneAudio(context as unknown as AudioContext);
  player.format("PCMU", "first");
  const frame = { streamId: "first", track: "inbound", chunk: 1, timestamp: 1400, payload: btoa("\xff".repeat(160)) };
  expect(player.play(frame)).toBe(true);
  context.currentTime = 11;
  expect(player.play({ ...frame, chunk: 2, timestamp: 1600 })).toBe(true);
  expect(sources[0].stop).toHaveBeenCalledOnce();
  expect(sources[1].start.mock.calls[0][0]).toBeCloseTo(11.18);
  player.format("PCMU", "second");
  expect(player.play({ ...frame, streamId: "second", timestamp: 0 })).toBe(true);
  context.currentTime = 12;
  expect(player.play({ ...frame, streamId: "second", chunk: 2, timestamp: 200 })).toBe(true);
  expect(sources[3].start.mock.calls[0][0]).toBeCloseTo(12.18);
  player.close();
});

it("flushes old audio on same-id provider reconnect and plays the first reused chunk", async () => {
  const { Context, sources } = audioFixture();
  const context = new Context(); await context.resume();
  const player = new PhoneAudio(context as unknown as AudioContext);
  const frame = { streamId: "stream", track:"inbound", chunk:1, timestamp:100000, payload:btoa("\xaa".repeat(160)) };
  player.format("PCMU","stream");
  expect(player.play(frame)).toBe(true);
  expect(player.pegel()).toBeGreaterThan(0);
  player.format("PCMU","stream");
  expect(sources[0].stop).toHaveBeenCalledOnce();
  expect(player.pegel()).toBe(0);
  expect(player.play(frame)).toBe(true);
  expect(player.play({...frame,chunk:2,timestamp:100020})).toBe(true);
  expect(sources[2].start.mock.calls[0][0]-sources[1].start.mock.calls[0][0]).toBeCloseTo(0.02);
  expect(player.play({...frame,streamId:"old"})).toBe(false);
  context.state="suspended";
  expect(player.play({...frame,chunk:3})).toBe(false);
  context.state="running";
  expect(player.play({...frame,chunk:4,payload:""})).toBe(false);
  expect(player.play({...frame,chunk:5,timestamp:99780})).toBe(false);
  context.currentTime=10.23;
  expect(player.play({...frame,chunk:6,timestamp:100021})).toBe(false);
  player.mute(true); player.mute(false); player.close();
});

it.each(["revoked","ended","other call","unmounted"])("aborts pending authorization for %s", async change => {
  audioFixture();
  const pending = Promise.withResolvers<Response>();
  const fetchTicket = vi.fn((_url:string, _init:RequestInit) => pending.promise);
  vi.stubGlobal("fetch",fetchTicket);
  const ws = vi.fn();
  vi.stubGlobal("WebSocket",ws);
  const view = render(<LiveMonitor id={9} aktiv zustimmung />);
  await userEvent.click(screen.getByRole("button",{name:"Live mithören"}));
  await waitFor(()=>expect(fetchTicket).toHaveBeenCalledOnce());
  if (change==="unmounted") view.unmount();
  else view.rerender(<LiveMonitor id={change==="other call"?10:9} aktiv={change!=="ended"} zustimmung={change!=="revoked"} />);
  expect(fetchTicket.mock.calls[0][1].signal?.aborted).toBe(true);
  await act(async()=>pending.resolve(Response.json({ticket:"late"})));
  expect(ws).not.toHaveBeenCalled();
});
it("handles unsupported audio and failed device initialization without requesting a ticket", async () => {
  const request = vi.fn(); vi.stubGlobal("fetch",request);
  vi.stubGlobal("AudioContext",undefined);
  render(<LiveMonitor id={9} aktiv zustimmung />);
  const button = screen.getByRole("button",{name:"Live mithören"});
  await userEvent.click(button);
  expect(screen.getByRole("status")).toHaveTextContent(/Browser/);
  const {Context} = audioFixture();
  vi.stubGlobal("AudioContext",class extends Context { override close = vi.fn(async () => { throw Error("closed"); }); override createGain = () => { throw Error("unavailable"); }; });
  await userEvent.click(button);
  expect(screen.getByRole("status")).toHaveTextContent(/Wiedergabe/);
  expect(request).not.toHaveBeenCalled();
});

it("reclaims completed buffers, limits duplicate history and preserves an external audio mode change", async () => {
  const session={type:"auto"};
  Object.defineProperty(navigator,"audioSession",{configurable:true,value:session});
  const release=activatePhonePlayback();
  session.type="play-and-record"; release();
  expect(session.type).toBe("play-and-record");
  Reflect.deleteProperty(navigator,"audioSession");
  const { Context,sources }=audioFixture();
  const ctx=new Context(); await ctx.resume();
  ctx.close.mockRejectedValueOnce(Error("context already disposed"));
  const player=new PhoneAudio(ctx as unknown as AudioContext);
  player.format("PCMA","test");
  const frame={streamId:"test",track:"inbound",payload:btoa("\xaa".repeat(160))};
  for(let i=0;i<513;i++){
    ctx.currentTime=10+i*0.02;
    expect(player.play({...frame,timestamp:i*20,chunk:i})).toBe(true);
    (sources[i] as unknown as {onended:()=>void}).onended();
  }
  expect(player.play({...frame,timestamp:10260,chunk:0})).toBe(true);
  player.close();
  expect(sources[0].stop).not.toHaveBeenCalled();
  expect(sources[513].stop).toHaveBeenCalledOnce();
});

it("disconnects the unlock buffer and discards a queued meter update on stop", async () => {
  const {sources}=audioFixture();
  const interval=vi.spyOn(window,"setInterval");
  vi.stubGlobal("fetch",()=>new Promise(()=>{}));
  const view=render(<LiveMonitor id={9} aktiv zustimmung />);
  await userEvent.click(screen.getByRole("button",{name:"Live mithören"}));
  const unlock=sources[0] as unknown as {onended:()=>void;disconnect:()=>void};
  unlock.onended(); expect(unlock.disconnect).toHaveBeenCalledOnce();
  const meter=interval.mock.calls.find(([,delay])=>delay===200)![0] as () => void;
  await userEvent.click(screen.getByRole("button",{name:"Mithören stoppen"}));
  act(()=>meter());
  expect(screen.queryByRole("progressbar")).toBeNull();
  view.rerender(<LiveMonitor id={9} aktiv={false} zustimmung={false} />);
  expect(view.container).toBeEmptyDOMElement();
  interval.mockRestore();
});
