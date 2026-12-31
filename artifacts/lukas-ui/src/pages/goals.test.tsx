// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { Goal } from "@workspace/api-client-react";
import Goals, { needsDecision } from "./goals";

const state = vi.hoisted(() => ({ goals: [] as unknown[], sent: [] as { method: string; path: string; body: unknown }[], fail: null as null | { status: number; error: string } }));
const goal = (over: Partial<Goal>): Goal => ({
  id: 1, title: "Laufen gehen", description: "Laufen gehen", priority: "medium", status: "active", progress: "", doneWhen: "", evidence: "", origin: "operator", steps: [], questions: [], agent: null, plan: null, planText: null,
  nextRun: null, lastRun: null, running: false, createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z", ...over,
});
beforeEach(() => {
  state.goals = []; state.sent = []; state.fail = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(String(url), "http://lukas.test").pathname, method = init?.method ?? "GET";
    if (method !== "GET") {
      state.sent.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (state.fail) return Response.json({ error: state.fail.error }, { status: state.fail.status });
      return method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(goal({}));
    }
    if (path.endsWith("/lukas/goals")) return Response.json(state.goals);
    if (path.endsWith("/lukas/agents")) return Response.json([{ id: "beobachter", name: "Beobachter", purpose: "", prompt: "", colour: "gold", abilities: [], suggestions: [], other: [], builtIn: false, uses: 0, profile: null, lastUsed: null }]);
    if (path.endsWith("/reports")) return Response.json([{ id: 4, agent: null, status: "ok", text: "Drei Wettbewerber werben mit Rabatten.", reached: false, createdAt: "2026-12-29T09:00:00Z" }]);
    return Response.json([]);
  }));
});
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Goals /></QueryClientProvider>);

it("puts what waits for a decision on top, and what is done at the end", async () => {
  state.goals = [
    goal({ id: 1, title: "Läuft weiter", agent: "beobachter", plan: { art: "woechentlich", zeit: "09:00", tage: [1] } }),
    goal({ id: 2, title: "Pausiert", status: "paused" }),
    goal({ id: 3, title: "Fertig", status: "completed" }),
    goal({ id: 4, title: "Fragt nach", status: "paused", evidence: "Zehn Läufe in vier Wochen." }),
  ];
  show();
  await waitFor(() => expect(screen.getAllByRole("button", { expanded: false }).filter(b => b.className === "ziel-kopf").map(b => within(b).getByText(/Läuft|Pausiert$|Fertig|Fragt/, { selector: "strong" }).textContent)).toEqual(["Fragt nach", "Läuft weiter", "Pausiert", "Fertig"]));
  expect(await screen.findByText(/Beobachter · Montag um 09:00/)).toBeVisible();
  expect((state.goals as Goal[]).map(needsDecision)).toEqual([false, false, false, true]);
});

it("lets the person decide whether a goal is reached", async () => {
  state.goals = [goal({ status: "paused", evidence: "Zehn Läufe in vier Wochen." })];
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Laufen gehen/ }));
  expect(screen.getByText("Zehn Läufe in vier Wochen.")).toBeVisible();
  // The question is answered above, so the same buttons are not offered a second time.
  expect(screen.queryByRole("button", { name: "Als erreicht markieren" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Weiter daran arbeiten" }));
  await waitFor(() => expect(state.sent).toEqual([{ method: "PATCH", path: "/api/lukas/goals/1", body: { status: "active" } }]));
  await waitFor(() => expect(screen.getByRole("button", { name: "Ja, erreicht" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Ja, erreicht" }));
  await waitFor(() => expect(state.sent.at(-1)?.body).toEqual({ status: "completed" }));
});

it("shows the reports, starts a run and says why it did not work", async () => {
  state.goals = [goal({})];
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Laufen gehen/ }));
  expect(await screen.findByText("Drei Wettbewerber werben mit Rabatten.")).toBeVisible();
  state.fail = { status: 409, error: "Daran wird gerade gearbeitet." };
  fireEvent.click(screen.getByRole("button", { name: "Jetzt daran arbeiten" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Daran wird gerade gearbeitet.");
  expect(state.sent[0]).toMatchObject({ method: "POST", path: "/api/lukas/goals/1/run" });
});

it("shows who does which section and asks what only the person knows", async () => {
  state.goals = [goal({ steps: [{ title: "Strecke suchen", agent: "beobachter", status: "done" }, { title: "Plan schreiben", agent: null, status: "open" }],
    questions: [{ question: "Wie oft in der Woche?", options: ["Zweimal", "Dreimal"], answer: "" }] })];
  show();
  const row = await screen.findByRole("button", { name: /Laufen gehen/ });
  expect(row).toHaveTextContent("Rückfrage");
  expect(row).toHaveTextContent("1 von 2 Abschnitten");
  fireEvent.click(row);
  expect(within(screen.getByRole("region", { name: "So gehe ich vor" })).getAllByRole("listitem").map(li => li.textContent)).toEqual(["Strecke suchenBeobachter · Fertig", "2Plan schreibenLukas · Kommt noch"]);
  const send = screen.getByRole("button", { name: "Antworten und weitermachen" });
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Dreimal" }));
  fireEvent.click(send);
  await waitFor(() => expect(state.sent).toEqual([{ method: "POST", path: "/api/lukas/goals/1/answers", body: { answers: ["Dreimal"] } }]));
});

it("deletes only after a second click", async () => {
  state.goals = [goal({})];
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Laufen gehen/ }));
  fireEvent.click(screen.getByRole("button", { name: "Ziel „Laufen gehen“ löschen" }));
  expect(state.sent).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Wirklich löschen" }));
  await waitFor(() => expect(state.sent).toEqual([{ method: "DELETE", path: "/api/lukas/goals/1", body: undefined }]));
});

it("saves a goal with agent, weekdays and the time zone of the person", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Konkurrenz beobachten/ }));
  expect(screen.getByLabelText("Titel")).toHaveValue("Konkurrenz beobachten");
  // An idea only fills the form. Nothing starts before it is saved.
  expect(state.sent).toEqual([]);
  await screen.findByRole("option", { name: "Beobachter" });
  fireEvent.change(screen.getByLabelText("Wer daran arbeitet"), { target: { value: "beobachter" } });
  fireEvent.click(screen.getByRole("button", { name: "Donnerstag" }));
  fireEvent.click(screen.getByRole("button", { name: "Montag" }));
  // One day always stays.
  fireEvent.click(screen.getByRole("button", { name: "Donnerstag" }));
  fireEvent.change(screen.getByLabelText("Uhrzeit"), { target: { value: "07:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Ziel setzen" }));
  await waitFor(() => expect(state.sent).toHaveLength(1));
  expect(state.sent[0]).toMatchObject({ method: "POST", path: "/api/lukas/goals", body: { title: "Konkurrenz beobachten", agent: "beobachter", plan: { art: "woechentlich", zeit: "07:30", tage: [4] }, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("changes a rhythm to intervals and back to none", async () => {
  state.goals = [goal({ plan: { art: "taeglich", zeit: "08:00" } })];
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Laufen gehen/ }));
  fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
  const often = screen.getByLabelText("Wie oft");
  expect(often).toHaveValue("taeglich");
  fireEvent.change(often, { target: { value: "intervall" } });
  fireEvent.change(screen.getByLabelText("Abstand"), { target: { value: "360" } });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(state.sent[0]).toMatchObject({ method: "PATCH", body: { plan: { art: "intervall", minuten: 360 } } }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
  fireEvent.change(screen.getByLabelText("Wie oft"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(state.sent[1]).toMatchObject({ body: { plan: null } }));
});
