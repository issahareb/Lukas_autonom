// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The emergency stop must really arrive from the start page: right path, right verb, active/out in
 * the body.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Notstopp as EmergencyStop } from "./emergency-stop";

type Call = { url: string; init?: RequestInit };
function server(stand: object, uncertain: object[] = []): Call[] {
  const callsValue: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    callsValue.push({ url, init });
    if (url.endsWith("/notstopp") && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ aktiv: body.aktiv, grund: body.grund, geaendertAt: null, startsperre: null }), { status: 200 });
    }
    if (url.endsWith("/check-status") && init?.method === "POST") return Response.json({status:"pending"});
    if (url.includes("/aktionen/") && init?.method === "POST") return Response.json({ok:true});
    if (url.includes("/aktionen")) return new Response(JSON.stringify(uncertain), { status: 200 });
    return new Response(JSON.stringify(stand), { status: 200 });
  });
  return callsValue;
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Notstopp", () => {
  it("only requests an available provider status and keeps a pending hold", async () => {
    const calls = server({aktiv:false}, [{id:9,werkzeug:"mcp_call",ergebnis:"",canCheckOrder:true}]);
    render(<EmergencyStop />);
    await userEvent.click(await screen.findByRole("button",{name:"Bestellstatus prüfen"}));
    expect(await screen.findByText("Noch unbestätigt. Keine Bestellung wiederholt.")).toBeInTheDocument();
    expect(screen.getByText("mcp_call")).toBeInTheDocument();
    const writes=calls.filter(c=>c.init?.method==="POST");
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toMatch(/\/aktionen\/9\/check-status$/);
  });
  it("prevents provider traffic during a stop and does not invent a status check", async () => {
    server({aktiv:true}, [{id:8,werkzeug:"mcp_call",ergebnis:"",canCheckOrder:true}]);
    render(<EmergencyStop />);
    expect(await screen.findByText("mcp_call")).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Bestellstatus prüfen"})).toBeNull();
  });
  it("sets the emergency stop with reason and shows it as an alarm", async () => {
    const callsValue = server({ aktiv: false, grund: "", geaendertAt: null, startsperre: null });
    vi.spyOn(window, "prompt").mockReturnValue("Falscher Anruf");
    render(<EmergencyStop />);
    await userEvent.click(await screen.findByRole("button", { name: /Not-Stopp: alles anhalten/ }));
    const post = callsValue.find(r => r.init?.method === "POST")!;
    expect(post.url).toMatch(/\/api\/lukas\/notstopp$/);
    expect(JSON.parse(String(post.init!.body))).toEqual({ aktiv: true, grund: "Falscher Anruf" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Not-Stopp aktiv");
  });

  it("Breaking off the dialogue does not", async () => {
    const callsValue = server({ aktiv: false, grund: "", geaendertAt: null, startsperre: null });
    vi.spyOn(window, "prompt").mockReturnValue(null);
    render(<EmergencyStop />);
    await userEvent.click(await screen.findByRole("button", { name: /Not-Stopp: alles anhalten/ }));
    expect(callsValue.some(r => r.init?.method === "POST")).toBe(false);
  });

  it("lifts an active emergency stop", async () => {
    const callsValue = server({ aktiv: true, grund: "Test", geaendertAt: null, startsperre: null });
    render(<EmergencyStop />);
    await userEvent.click(await screen.findByRole("button", { name: /Aufheben/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(JSON.parse(String(callsValue.find(r => r.init?.method === "POST")!.init!.body)).aktiv).toBe(false);
  });

  it("shows uncertain actions and marks them as reviewed", async () => {
    const callsValue = server({ aktiv: false, grund: "", geaendertAt: null, startsperre: null },
      [{ id: 5, werkzeug: "ruf_an", ergebnis: "Prozess wurde beendet", createdAt: new Date().toISOString() }]);
    render(<EmergencyStop />);
    expect(await screen.findByText("ruf_an")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Geprüft" }));
    await waitFor(() => expect(screen.queryByText("ruf_an")).toBeNull());
    expect(callsValue.some(r => r.url.endsWith("/api/lukas/aktionen/5/geklaert") && r.init?.method === "POST")).toBe(true);
  });
});

it("uses the same stop contract in English and retains the operator's reason", async () => {
  localStorage.setItem("lukas_sprache","en");
  const calls = server({aktiv:false,grund:"",startsperre:null});
  const prompt = vi.spyOn(window, "prompt").mockReturnValue("Bitte manuell prüfen");
  render(<EmergencyStop />);
  await userEvent.click(await screen.findByRole("button", {name:/Emergency stop/}));
  expect(prompt.mock.calls[0][0]).toContain("autonomous runs");
  const request = calls.find(c=>c.init?.method==="POST")!;
  expect(request.url).toMatch(/\/api\/lukas\/notstopp$/);
  expect(JSON.parse(String(request.init?.body))).toEqual({aktiv:true,grund:"Bitte manuell prüfen"});
  expect(await screen.findByRole("alert")).toHaveTextContent("Emergency stop is active.");
  expect(screen.getByRole("alert")).toHaveTextContent("Bitte manuell prüfen");
  await userEvent.click(screen.getByRole("button",{name:"Release stop"}));
  await waitFor(()=>expect(screen.queryByRole("alert")).toBeNull());
  expect(calls.filter(c=>c.init?.method==="POST")).toHaveLength(2);
});
it("never marks an uncertain action as reviewed on a rejected request", async () => {
  localStorage.setItem("lukas_sprache","en");
  vi.stubGlobal("fetch",async (url:string, init?:RequestInit) => init?.method==="POST" ?
    new Response("",{status:403}) : Response.json(url.includes("aktionen") ?
      [{id:8,werkzeug:"email_send",ergebnis:"status unknown"}] : {aktiv:true,grund:"",startsperre:null}));
  render(<EmergencyStop/>);
  await userEvent.click(await screen.findByRole("button",{name:"Reviewed"}));
  expect(await screen.findByRole("status")).toHaveTextContent("Could not save the review");
  expect(screen.getByRole("list",{name:"Actions with an uncertain outcome"})).toHaveTextContent("email_send");
  expect(screen.getByRole("alert")).toBeInTheDocument();
});

const sms = (id: number, smsId: number|null) => ({
  id, smsId, werkzeug: "send_sms", ergebnis: '{"nummer":"private-number"}', createdAt: "2026-01-19T13:05:00Z",
});

it("shows only the linked SMS and releases just that hold after an explicit confirmation", async () => {
  localStorage.setItem("lukas_sprache", "de");
  const calls = server({aktiv:false}, [sms(28, 73),sms(31, 76)]);
  render(<EmergencyStop/>);
  const a = await screen.findByRole("link",{name:"SMS #73"});
  expect(a).toHaveAttribute("href","/telefon?sms=73");
  expect(screen.queryByText(/private-number|send_sms/)).toBeNull();
  const writes = () => calls.filter(c => c.init?.method==="POST");
  await userEvent.click(screen.getByRole("button",{name:"Sperre für SMS #73 prüfen"}));
  const modal = await screen.findByRole("alertdialog");
  expect(modal).toHaveTextContent("SMS #73");
  expect(modal).toHaveTextContent("ClickSend");
  expect(modal).toHaveTextContent("keine SMS");
  await userEvent.click(screen.getByRole("button",{name:"Abbrechen"}));
  expect(writes()).toHaveLength(0);
  await userEvent.click(screen.getByRole("button",{name:"Sperre für SMS #76 prüfen"}));
  await userEvent.click(screen.getByRole("button",{name:"Sperre aufheben"}));
  await waitFor(()=>expect(screen.queryByRole("link",{name:"SMS #76"})).toBeNull());
  expect(screen.getByRole("link",{name:"SMS #73"})).toBeInTheDocument();
  expect(writes()).toHaveLength(1);
  expect(writes()[0].url).toMatch(/\/aktionen\/31\/review-sms$/);
  expect(JSON.parse(String(writes()[0].init?.body))).toEqual({reviewedSmsId:76});
  expect(await screen.findByRole("status")).toHaveTextContent("Keine SMS versendet");
});

it("does not link a legacy hold or claim a release on a malformed response", async () => {
  localStorage.setItem("lukas_sprache","en");
  const writes: unknown[]=[];
  vi.stubGlobal("fetch",async (url:string, init?:RequestInit) => {
    if (init?.method==="POST") {
      writes.push(JSON.parse(String(init.body)));
      return Response.json({ok:"yes"});
    }
    return Response.json(url.includes("aktionen") ? [sms(18,null)] : {aktiv:false});
  });
  render(<EmergencyStop/>);
  const check=await screen.findByRole("button",{name:"Review SMS hold for action #18"});
  expect(screen.queryByRole("link")).toBeNull();
  await userEvent.click(check);
  const modal=await screen.findByRole("alertdialog");
  expect(modal).toHaveTextContent("No linked SMS");
  await userEvent.click(screen.getByRole("button",{name:"Release hold"}));
  expect(await screen.findByRole("status")).toHaveTextContent("Could not save the review");
  expect(check).toBeInTheDocument();
  expect(writes).toEqual([{reviewedSmsId:null}]);
});

it("keeps an uncertain SMS on screen when the review target changed", async () => {
  localStorage.setItem("lukas_sprache","en");
  vi.stubGlobal("fetch",async (url:string,init?:RequestInit) => init?.method==="POST"
    ? Response.json({error:"private-response"},{status:409})
    : Response.json(url.includes("aktionen")?[sms(29,51)]:{aktiv:false}));
  render(<EmergencyStop/>);
  await userEvent.click(await screen.findByRole("button",{name:"Review hold for SMS #51"}));
  await userEvent.click(screen.getByRole("button",{name:"Release hold"}));
  expect(await screen.findByRole("status")).toHaveTextContent("Could not save the review");
  expect(screen.queryByText(/private-response/)).toBeNull();
  expect(screen.getByRole("link",{name:"SMS #51"})).toBeInTheDocument();
});
