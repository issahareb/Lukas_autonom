// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BusinessReplay } from "./business-replay";

const slot = "lukas_business_replay";
const endpoint = "/api/lukas/telefon/business-call/replay";
const secret = "5".repeat(64);
const request = vi.fn<typeof fetch>();
const create = vi.fn(() => "blob:private");
const revoke = vi.fn();
const pending = (state = "waiting") => Response.json({state},{status:202});
const result = (remaining = "299000", quiet = "false", type = "audio/wav") =>
  new Response(new Uint8Array([0,1]), { headers: { "Content-Type":type, "X-Remaining-Ms":remaining, "X-Audio-Silent":quiet } });
const open = () => render(<BusinessReplay live={false}/>);
const saved = () => { sessionStorage.setItem(slot,secret); return open(); };
const click = (name = "Ansage speichern") => fireEvent.click(screen.getByRole("button",{name}));

beforeEach(() => {
  localStorage.setItem("lukas_token","owner");
  sessionStorage.removeItem(slot);
  request.mockReset();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("URL", class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
  vi.spyOn(HTMLMediaElement.prototype,"pause").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStorage.removeItem(slot);
  localStorage.removeItem("lukas_token");
});

it("requires a tap and returns to a private replay after leaving the page", async () => {
  request.mockResolvedValueOnce(pending()).mockResolvedValueOnce(pending("receiving"))
    .mockResolvedValueOnce(result()).mockResolvedValueOnce(new Response(null,{status:204}));
  const first = open();
  expect(request).not.toHaveBeenCalled();
  click();
  await screen.findByText(/Aufnahme läuft/);
  const key = sessionStorage.getItem(slot);
  expect(key).toMatch(/^[a-f0-9]{64}$/);
  first.unmount();
  open();
  const audio = await screen.findByLabelText("Private Ansage");
  expect(audio.getAttribute("src")).toBe("blob:private");
  expect(audio.hasAttribute("controls")).toBe(true);
  expect(audio.hasAttribute("autoplay")).toBe(false);
  click("Stoppen und löschen");
  await screen.findByText(/Aufnahme gelöscht/);
  expect(screen.queryByLabelText("Private Ansage")).toBeNull();
  expect(sessionStorage.getItem(slot)).toBeNull();
  expect(revoke).toHaveBeenCalledWith("blob:private");
  expect(request.mock.calls.map(([,init])=>init?.method)).toEqual(["POST","GET","GET","DELETE"]);
  for (const [url,init] of request.mock.calls) {
    expect(url).toBe(endpoint);
    expect(init?.headers).toEqual({Authorization:"Bearer owner","X-Replay-Key":key});
    expect(init?.cache).toBe("no-store");
  }
});

it("does not accept an invalid response as saved audio", async () => {
  request.mockResolvedValueOnce(result("1","false","text/html")).mockResolvedValueOnce(result("300001"))
    .mockResolvedValueOnce(result("0")).mockResolvedValueOnce(result("NaN")).mockResolvedValueOnce(result("2000","true"));
  saved();
  await screen.findByText(/nicht geprüft/);
  for (let i=2;i<=5;i++) {
    click("Status aktualisieren");
    await waitFor(()=>expect(request).toHaveBeenCalledTimes(i));
    if (i < 5) expect(create).not.toHaveBeenCalled();
  }
  await screen.findByText(/nur Stille/);
  expect(create).toHaveBeenCalledOnce();
});

it("polls until ready and revokes at the actual expiry",async()=>{
  vi.useFakeTimers();
  request.mockResolvedValueOnce(pending()).mockResolvedValueOnce(result("12000"));
  await act(async()=>{ saved(); });
  expect(screen.getByText(/Bereit für 90/)).toBeTruthy();
  await act(async()=>{ await vi.advanceTimersByTimeAsync(2500); });
  expect(request).toHaveBeenCalledTimes(2);
  expect(screen.queryByLabelText("Private Ansage")).toBeTruthy();
  await act(async()=>{ await vi.advanceTimersByTimeAsync(11999); });
  expect(revoke).not.toHaveBeenCalled();
  await act(async()=>{ await vi.advanceTimersByTimeAsync(1); });
  expect(revoke).toHaveBeenCalledOnce();
  expect(sessionStorage.getItem(slot)).toBeNull();
});
it("pauses polling while hidden and discards a late response",async()=>{
  let complete!: (response: Response) => void;
  request.mockImplementationOnce(()=>new Promise(r=>{ complete=r; })).mockResolvedValueOnce(result());
  saved();
  const hidden = vi.spyOn(document,"hidden","get").mockReturnValue(true);
  fireEvent(document,new Event("visibilitychange"));
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async()=>complete(result()));
  expect(create).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  fireEvent(window,new Event("pageshow"));
  await screen.findByLabelText("Private Ansage");
  expect(create).toHaveBeenCalledOnce();
  fireEvent(window,new Event("pagehide"));
  expect(revoke).toHaveBeenCalledOnce();
});
it.each([204,404])("forgets an empty or expired slot (%i)",async code=>{
  request.mockResolvedValueOnce(new Response(null,{status:code}));
  saved();
  await screen.findByText(code===204 ? /Kein Ton/ : /nicht mehr verfügbar/);
  expect(sessionStorage.getItem(slot)).toBeNull();
});
it.each([409,503])("does not wait on a rejected request (%i)",async code=>{
  request.mockResolvedValueOnce(new Response(null,{status:code}));
  open(); click();
  await screen.findByText(code===409 ? /noch aktiv/ : /gestartet werden/);
  expect(sessionStorage.getItem(slot)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});
it("does not arm when the owner is signed out or live reception is active", async()=>{
  const view = render(<BusinessReplay live/>);
  click();
  expect(request).not.toHaveBeenCalled();
  view.rerender(<BusinessReplay live={false}/>);
  localStorage.removeItem("lukas_token");
  click();
  await screen.findByText(/nicht geprüft/);
  expect(request).not.toHaveBeenCalled();
});
it("does not retry POST after a lost response and supports deletion after expiry",async()=>{
  request.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(pending())
    .mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(pending())
    .mockResolvedValueOnce(new Response(null,{status:404}));
  open(); click();
  await screen.findByText(/Bereit für 90/);
  click("Stoppen und löschen");
  await waitFor(()=>expect(request).toHaveBeenCalledTimes(4));
  click("Stoppen und löschen");
  await screen.findByText(/Aufnahme gelöscht/);
  expect(request.mock.calls.map(([,init])=>init?.method)).toEqual(["POST","GET","DELETE","GET","DELETE"]);
});

it.each(["json","blob","reject"])("ignores a late %s callback when the tab has left", async kind => {
  let complete!: () => void;
  const waiting = new Promise<void>(resolve => { complete = resolve; });
  const reply = kind === "json" ? pending() : result();
  const read = vi.fn(async () => { await waiting; if (kind === "reject") throw Error(); return {}; });
  Object.assign(reply, kind === "json" ? {json:read} : {blob:read});
  request.mockResolvedValueOnce(reply);
  saved();
  await waitFor(()=>expect(read).toHaveBeenCalled());
  fireEvent(window,new Event("pagehide"));
  await act(async()=>complete());
  expect(create).not.toHaveBeenCalled();
  expect(screen.queryByRole("status")).toBeNull();
});
it("never plays audio whose TTL expired while reading the response",async()=>{
  vi.useFakeTimers();
  const reply = result("2000");
  Object.assign(reply,{blob:async()=>{ vi.setSystemTime(Date.now()+2000); return new Blob(); }});
  request.mockResolvedValueOnce(reply);
  await act(async()=>{ saved(); });
  expect(screen.getByText(/nicht mehr verfügbar/)).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
});
it.each([true,false])("ignores a late start response after unmount (%s)", async fails=>{
  let complete!: () => void;
  const waiting = new Promise<void>(resolve => { complete = resolve; });
  request.mockImplementationOnce(async()=>{ await waiting; if(fails) throw Error(); return pending(); });
  const view = open();
  click();
  view.unmount();
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async()=>complete());
  expect(request).toHaveBeenCalledOnce();
});
