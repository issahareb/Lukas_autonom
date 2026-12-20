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
    if (url.includes("/aktionen/") && init?.method === "POST") return new Response("{}", { status: 200 });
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

  it("shows unclear actions and marks them as clothed", async () => {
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
