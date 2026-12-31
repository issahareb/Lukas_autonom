// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import Agents from "./agents";

type Sent = { method: string; path: string; body: any };
const state = vi.hoisted(() => ({ agents: [] as any[], groups: [] as any[], detail: null as any, sent: [] as any[], fail: "" }));
vi.mock("@/components/lukas-avatar", () => ({ LukasAvatar: () => null }));
const agent = (over: object) => ({ id: "rechercheur", name: "Rechercheur", purpose: "Sucht und belegt.", prompt: "Suche.", colour: "eis", profile: null, abilities: ["web"], suggestions: [], other: [], builtIn: true, uses: 0, lastUsed: null, ...over });
const group = (over: object) => ({ id: 9, name: "Runde", members: ["lukas", "rechercheur"], running: false, speaking: null, updatedAt: "2026-12-30T10:00:00Z", ...over });
const message = (id: number, from: string, name: string, text: string, failed = false) => ({ id, from, name, text, failed, createdAt: "2026-12-30T10:00:00Z" });
beforeEach(() => {
  state.agents = [agent({}), agent({ id: "beobachter", name: "Beobachter", purpose: "Schaut auf die Konkurrenz.", colour: "gold", builtIn: false })];
  state.groups = []; state.detail = { ...group({}), messages: [] }; state.sent = []; state.fail = "";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(String(url), "http://lukas.test").pathname.replace("/api/lukas", ""), method = init?.method ?? "GET";
    if (method !== "GET") {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      (state.sent as Sent[]).push({ method, path, body });
      if (state.fail) return Response.json({ error: state.fail }, { status: 502 });
      if (path === "/agents/draft") return Response.json({ name: "Texter", purpose: "Schreibt Beiträge.", prompt: "Schreibe klar.", colour: "rose", abilities: ["web", "mail"], suggestions: ["Schreib einen Beitrag"] });
      if (path === "/agents") return Response.json(agent({ ...body, id: "texter", builtIn: false }), { status: 201 });
      if (path === "/groups") { state.detail = { ...group({ members: body.members }), messages: [] }; return Response.json(group({ members: body.members }), { status: 201 }); }
      if (path.endsWith("/messages")) return Response.json(message(1, "user", "", body.text), { status: 202 });
      if (method === "PATCH") return Response.json(group(body));
      return new Response(null, { status: 204 });
    }
    if (path === "/agents") return Response.json(state.agents);
    if (path === "/groups") return Response.json(state.groups);
    return Response.json(state.detail);
  }));
});
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Agents /></QueryClientProvider>);

it("shows the person's own agents first; only those can be changed", async () => {
  show();
  await screen.findByText("Rechercheur", { selector: ".agent strong" });
  expect([...document.querySelectorAll(".agent strong")].map(n => n.textContent)).toEqual(["Beobachter", "Rechercheur"]);
  expect(screen.getByRole("button", { name: "Beobachter bearbeiten" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Rechercheur bearbeiten" })).toBeNull();
});

it("has an agent drafted from one sentence, and writes with it after saving", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Neuer Agent" }));
  fireEvent.change(screen.getByLabelText("Wofür ist der Agent da?"), { target: { value: " Er schreibt Beiträge. " } });
  fireEvent.click(screen.getByRole("button", { name: "Entwerfen lassen" }));
  expect(await screen.findByLabelText("Name")).toHaveValue("Texter");
  expect(state.sent).toEqual([{ method: "POST", path: "/agents/draft", body: { idea: "Er schreibt Beiträge." } }]);
  expect(screen.getByRole("radio", { name: "Rosé" })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "Minze" }));
  fireEvent.click(screen.getByRole("button", { name: /^Mail/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Gedächtnis/ }));
  fireEvent.click(screen.getByRole("button", { name: "Agent anlegen" }));
  await waitFor(() => expect(state.sent.at(-1)).toEqual({ method: "POST", path: "/groups", body: { members: ["texter"] } }));
  expect(state.sent[1]).toEqual({ method: "POST", path: "/agents", body: { name: "Texter", purpose: "Schreibt Beiträge.", prompt: "Schreibe klar.", colour: "minze", abilities: ["web", "memory"], profile: null, suggestions: ["Schreib einen Beitrag"] } });
  expect(await screen.findByLabelText("Nachricht an die Gruppe")).toBeVisible();
});

it("keeps the idea when no draft came, and lets the person fill the form in", async () => {
  state.fail = "Der Entwurf ist nicht gelungen.";
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Texte schreiben" }));
  fireEvent.click(screen.getByRole("button", { name: "Entwerfen lassen" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Der Entwurf ist nicht gelungen.");
  expect((screen.getByLabelText("Wofür ist der Agent da?") as HTMLTextAreaElement).value).toContain("Newsletter");
  fireEvent.click(screen.getByRole("button", { name: "Selbst ausfüllen" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Agent anlegen" })).toBeDisabled();
});

it("opens the conversation with one agent again instead of a second one", async () => {
  state.groups = [group({ id: 5, name: "Beobachter", members: ["beobachter"] })];
  state.detail = { ...group({ id: 5, name: "Beobachter", members: ["beobachter"] }), messages: [] };
  show();
  await screen.findByText("Beobachter", { selector: ".gespraech strong" });
  fireEvent.click(screen.getByText("Schaut auf die Konkurrenz."));
  await waitFor(() => expect(screen.getByLabelText("Name des Gesprächs")).toHaveValue("Beobachter"));
  expect(state.sent).toEqual([]);
});

it("starts a group with Lukas and at most six", async () => {
  state.agents = Array.from({ length: 7 }, (_, i) => agent({ id: "a" + i, name: "Agent " + i }));
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Neue Gruppe" }));
  const members = within(screen.getByRole("group", { name: "Teilnehmer" }));
  expect(members.getByRole("button", { name: "Lukas" })).toHaveAttribute("aria-pressed", "true");
  for (let i = 0; i < 5; i++) fireEvent.click(members.getByRole("button", { name: "Agent " + i }));
  expect(members.getByRole("button", { name: "Agent 5" })).toBeDisabled();
  fireEvent.click(members.getByRole("button", { name: "Agent 0" }));
  expect(members.getByRole("button", { name: "Agent 5" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Gespräch beginnen" }));
  await waitFor(() => expect(state.sent).toEqual([{ method: "POST", path: "/groups", body: { members: ["lukas", "a1", "a2", "a3", "a4"] } }]));
});

it("shows who wrote what, who is writing, and picks somebody with @", async () => {
  state.groups = [group({})];
  state.detail = { ...group({}), messages: [message(1, "user", "", "Lohnt sich das?"), message(2, "rechercheur", "Rechercheur", "Ja, laut Quelle."), message(3, "lukas", "Lukas", "Ich sehe ein Risiko.")] };
  show();
  fireEvent.click(await screen.findByText("Runde"));
  const log = await screen.findByRole("log");
  expect(await within(log).findByText("Ich sehe ein Risiko.")).toBeVisible();
  expect(within(log).getAllByRole("heading").map(h => h.firstChild?.textContent)).toEqual(["Rechercheur", "Lukas"]);
  const field = screen.getByLabelText("Nachricht an die Gruppe");
  fireEvent.change(field, { target: { value: "Bitte prüf das, @re" } });
  // Enter takes the name first. Only the next one sends.
  fireEvent.keyDown(field, { key: "Enter" });
  expect(field).toHaveValue("Bitte prüf das, @rechercheur ");
  state.detail = { ...state.detail, running: true, speaking: "rechercheur" };
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(state.sent).toEqual([{ method: "POST", path: "/groups/9/messages", body: { text: "Bitte prüf das, @rechercheur" } }]));
  expect(await screen.findByText("Rechercheur schreibt …")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Antwort stoppen" }));
  await waitFor(() => expect(state.sent.at(-1)).toMatchObject({ method: "POST", path: "/groups/9/stop" }));
});

it("gives a message back that could not be sent", async () => {
  state.groups = [group({})]; state.fail = "Der Not-Stopp ist aktiv.";
  show();
  fireEvent.click(await screen.findByText("Runde"));
  const field = await screen.findByLabelText("Nachricht an die Gruppe");
  await waitFor(() => expect(field).toHaveAttribute("placeholder", "Nachricht an alle …"));
  fireEvent.change(field, { target: { value: "Hallo zusammen" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(await screen.findByRole("alert")).toHaveTextContent("Der Not-Stopp ist aktiv.");
  expect(field).toHaveValue("Hallo zusammen");
});
