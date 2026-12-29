// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listenToCall } from "./phone-listener";
import { PhoneAudio } from "./phone-audio";

class Socket {
  static all: Socket[] = [];
  onmessage: ((event: {data: string}) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: {code: number}) => void) | null = null;
  close = vi.fn();
  constructor(public url: URL) { Socket.all.push(this); }
  send(data: unknown) { this.onmessage?.({data: JSON.stringify(data)}); }
}
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const ticket = (n: number) => Response.json({ ticket: "ticket-" + n });
const request = vi.fn<typeof fetch>();
const visibility = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", {configurable:true, value:hidden});
  document.dispatchEvent(new Event("visibilitychange"));
};
let cancel: () => void;
function start() {
  const audio = { resume: vi.fn(async () => {}), state: "running", onstatechange: null as null | (() => void) };
  const player = { reset: vi.fn(), format: vi.fn(), play: vi.fn(() => true) };
  const status = vi.fn(), finish = vi.fn(() => cancel());
  cancel = listenToCall(15, audio as unknown as AudioContext, player as unknown as PhoneAudio, s => s, status, finish);
  return { audio, player, status, finish };
}
beforeEach(() => {
  vi.useFakeTimers();
  Socket.all = [];
  request.mockReset().mockImplementation(async () => ticket(request.mock.calls.length));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("WebSocket", Socket);
});
afterEach(() => {
  cancel();
  Reflect.deleteProperty(document, "hidden");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("resumes only a requested listener, with a fresh ticket and an empty buffer", async () => {
  const { player, status, audio } = start();
  await advance();
  const first = Socket.all[0];
  expect(first.url.searchParams.get("ticket")).toBe("ticket-1");
  expect(first.url.pathname).toBe("/api/telefon/live-player");
  expect(first.url.protocol).toBe("ws:");
  expect(request.mock.calls[0][1]?.headers).toEqual({});
  const oldMessage = first.onmessage!;
  visibility(true);
  expect(first.close).toHaveBeenCalledOnce();
  expect(player.reset).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  audio.state = "suspended"; audio.onstatechange!();
  oldMessage({data:'{"type":"audio"}'});
  expect(player.play).not.toHaveBeenCalled();
  await advance(60000);
  expect(request).toHaveBeenCalledOnce();
  audio.state = "running";
  visibility(false);
  window.dispatchEvent(new Event("pageshow"));
  await advance();
  expect(audio.resume).toHaveBeenCalledTimes(2);
  expect(Socket.all[1].url.searchParams.get("ticket")).toBe("ticket-2");
  expect(request).toHaveBeenCalledTimes(2);
  expect(status).toHaveBeenCalledWith("Listening paused. Returning to this page will reconnect.");
  cancel();
  visibility(true); visibility(false);
  await advance(30000);
  expect(request).toHaveBeenCalledTimes(2);
});
it("handles page cache restoration, sound interruptions and a stopped backoff", async () => {
  visibility(true);
  const { audio } = start();
  await advance();
  expect(request).not.toHaveBeenCalled();
  visibility(false); await advance();
  window.dispatchEvent(new Event("pagehide"));
  expect(Socket.all[0].close).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event("pageshow")); await advance();
  audio.onstatechange!();
  audio.state = "interrupted"; audio.onstatechange!();
  expect(Socket.all[1].close).toHaveBeenCalledOnce();
  audio.state = "running";
  await advance(500);
  expect(request).toHaveBeenCalledTimes(3);
  Socket.all[2].onerror!(); cancel();
  await advance(10000);
  expect(request).toHaveBeenCalledTimes(3);
});
it("bounds recovery after network, server, socket and handshake errors", async () => {
  request.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Response("", {status:503}));
  const { finish } = start();
  await advance(499); expect(request).toHaveBeenCalledTimes(1);
  await advance(1); expect(request).toHaveBeenCalledTimes(2);
  await advance(999); expect(request).toHaveBeenCalledTimes(2);
  await advance(1); expect(request).toHaveBeenCalledTimes(3);
  Socket.all[0].onclose!({code:1006});
  await advance(1999); expect(request).toHaveBeenCalledTimes(3);
  await advance(1); expect(request).toHaveBeenCalledTimes(4);
  await advance(9999); expect(finish).not.toHaveBeenCalled();
  await advance(1); expect(finish).toHaveBeenCalledWith("Live connection interrupted. Restart to resume.");
  await advance(60000); expect(request).toHaveBeenCalledTimes(4);
});
it("retries silence, never lets waiting packets defeat the audio timeout and resets backoff on audio", async () => {
  const { player, status, finish } = start(); await advance();
  const ws = Socket.all[0];
  ws.send({type:"waiting"});
  await advance(10000);
  ws.send({type:"waiting", message:"waiting for provider"});
  expect(status).toHaveBeenLastCalledWith("waiting for provider");
  await advance(4999); expect(ws.close).not.toHaveBeenCalled();
  await advance(501);
  expect(Socket.all).toHaveLength(2);
  const next = Socket.all[1];
  next.send({type:"format",codec:"PCMU",streamId:"a"});
  expect(player.format).toHaveBeenCalledWith("PCMU","a");
  player.play.mockReturnValueOnce(false);
  next.send({type:"audio"});
  expect(status).not.toHaveBeenCalledWith("Receiving call audio");
  await advance(14000); next.send({type:"audio"});
  expect(status).toHaveBeenLastCalledWith("Receiving call audio");
  await advance(14999); expect(next.close).not.toHaveBeenCalled();
  await advance(501); expect(request).toHaveBeenCalledTimes(3);
  Socket.all[2].send({type:"end",message:"call ended"});
  await advance(60000); expect(request).toHaveBeenCalledTimes(3);
  expect(finish).toHaveBeenCalledWith("call ended");
});
it.each([401,403,409,429])("stops on HTTP %i even during recovery", async code => {
  const { finish } = start(); await advance();
  request.mockResolvedValueOnce(Response.json({error:"denied"},{status:code}));
  Socket.all[0].onerror!();
  await advance(60000);
  expect(request).toHaveBeenCalledTimes(2);
  expect(Socket.all).toHaveLength(1);
  expect(finish).toHaveBeenCalledWith("Der Zugriff wurde verweigert.");
});
it.each(["{}","not json",'{"ticket":""}'])("rejects malformed ticket %s", async body => {
  request.mockResolvedValueOnce(new Response(body));
  const { finish } = start(); await advance(30000);
  expect(finish).toHaveBeenCalledWith("Could not connect to live call audio.");
  expect(Socket.all).toHaveLength(0);
});
it("stops on policy closure", async () => {
  const { finish } = start(); await advance();
  Socket.all[0].onclose!({code:1008});
  await advance(30000);
  expect(finish).toHaveBeenCalledWith("Listening ended.");
  expect(request).toHaveBeenCalledOnce();
});
it("stops on invalid media JSON", async () => {
  const { finish } = start(); await advance();
  Socket.all[0].onmessage!({data:"!"});
  expect(finish).toHaveBeenCalledWith("Invalid audio stream.");
});
it("requires a user gesture again when audio cannot resume", async () => {
  const { audio, finish } = start(); audio.state = "suspended"; await advance();
  expect(finish).toHaveBeenCalledWith("Playback did not start. Tap again.");
  expect(request).not.toHaveBeenCalled();
});
it("ignores an aborted resume and delayed ticket or JSON resolutions", async () => {
  start(); cancel(); await advance(); expect(request).not.toHaveBeenCalled();
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  start(); await advance(); cancel(); response.resolve(ticket(1)); await advance();
  const body = Promise.withResolvers<unknown>();
  request.mockResolvedValueOnce({ok:true,status:200,json:()=>body.promise} as Response);
  start(); await advance(); cancel(); body.resolve({ticket:"old"}); await advance();
  const late = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(late.promise);
  start(); await advance(); cancel(); late.reject(new Error("late")); await advance(20000);
  expect(request).toHaveBeenCalledTimes(3);
  expect(Socket.all).toHaveLength(0);
});
it("uses secure sockets on HTTPS and ignores unrelated events and a queued retry after stop", async () => {
  vi.stubGlobal("location",new URL("https://dashboard.example.test/"));
  const timeout=vi.spyOn(window,"setTimeout");
  const { status,finish }=start();
  await advance();
  const socket=Socket.all[0];
  expect(socket.url.protocol).toBe("wss:");
  socket.send({type:"ignored"});
  expect(finish).not.toHaveBeenCalled();
  expect(status).toHaveBeenLastCalledWith("Waiting for call audio …");
  socket.onerror!();
  const callback=timeout.mock.calls.find(([,delay])=>delay===500)![0] as () => void;
  cancel(); callback();
  await advance(1000);
  expect(request).toHaveBeenCalledOnce();
  timeout.mockRestore();
});
