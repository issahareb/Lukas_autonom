// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Mcp from "./mcp";

const server = { id: 1, slug: "kalender", name: "Kalender", url: "https://example.com/mcp", status: "connected", tools: [{name: "read"}], selectedTools: [], permittedTools: ["read"], accessRevision: "a".repeat(64), riskTier: "R2", enabled: true, authorized: true };
function setup() {
  const requests: Array<{url: string; init?: RequestInit}> = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    requests.push({url: String(url), init});
    return Promise.resolve(new Response(JSON.stringify({servers: [server, {...server, id: 2, name: "Ablage", status: "error"}]}), {status: 200, headers: {"content-type": "application/json"}}));
  });
  return requests;
}
describe("Service access", () => {
  it("uses a revision-bound empty allowlist to revoke the last tool", async () => {
    const requests=setup();
    render(<Mcp />);
    await screen.findByText("Kalender");
    await userEvent.click(screen.getAllByRole("button",{name:/Werkzeug.*erlaubt/})[0]);
    const toggle=screen.getByRole("checkbox",{name:"Zugriff auf read erlauben"});
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    await waitFor(()=>expect(requests.some(r=>r.init?.method==="PATCH")).toBe(true));
    const sent=requests.find(r=>r.init?.method==="PATCH");
    expect(sent?.url).toBe("/api/lukas/mcp/1");
    expect(JSON.parse(String(sent?.init?.body))).toEqual({access:{version:1,tools:[],revision:server.accessRevision}});
  });
  it("never converts display preferences into tool permissions",async()=>{
    const requests=setup();
    render(<Mcp />);
    await screen.findByText("Kalender");
    await userEvent.click(screen.getAllByRole("button",{name:/Werkzeug.*erlaubt/})[0]);
    await userEvent.click(screen.getByRole("checkbox",{name:"read bevorzugen"}));
    const sent=requests.find(r=>r.init?.method==="PATCH");
    expect(JSON.parse(String(sent?.init?.body))).toEqual({selectedTools:["read"]});
  });
  it("filters services and opens the setup only on request", async () => {
    setup(); render(<Mcp />);
    await screen.findByText("Kalender");
    expect(screen.queryByLabelText("Name des Servers")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Prüfen" }));
    expect(screen.getByText("Ablage")).toBeInTheDocument();
    expect(screen.queryByText("Kalender")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Alle Dienste" }));
    await userEvent.type(screen.getByRole("searchbox"), "Kalender");
    expect(screen.getByText("Kalender")).toBeInTheDocument();
    expect(screen.queryByText("Ablage")).not.toBeInTheDocument();
  });
  it("maintains the address and name when creating and closes the dialogue after success", async () => {
    const requests = setup(); render(<Mcp />);
    await userEvent.click(screen.getByRole("button", {name: "Verbindung hinzufügen"}));
    await userEvent.type(screen.getByLabelText("Name des Servers"), "Projekte");
    await userEvent.type(screen.getByLabelText("Adresse des Servers"), "https://example.com/projects");
    await userEvent.click(screen.getByRole("button", {name: "Anlegen"}));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const request = requests.find(r => r.init?.method === "POST");
    expect(request?.url).toBe("/api/lukas/mcp");
    expect(JSON.parse(String(request?.init?.body))).toEqual({name: "Projekte", url: "https://example.com/projects"});
  });
});
