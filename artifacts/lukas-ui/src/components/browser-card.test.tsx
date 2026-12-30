// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BrowserView, Handover } from "@/lib/browser-view";
import { BrowserCard } from "./browser-card";

const handover: Handover = { surface: "lukas-browser", id: "h", conversationId: 9, sitzung: "shop", grund: "Melde dich bitte an.", art: "anmeldung" };
const page: BrowserView = { ok: true, offen: true, url: "https://shop.example/login", bild: "QUJD", stand: "1", breite: 800, hoehe: 600, uebernommen: true, feld: null };
let calls: { path: string; body: Record<string, any> }[], answers: Record<string, () => Partial<BrowserView> | number>;
beforeEach(() => {
  calls = []; answers = {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = String(url).split("/").pop()!; calls.push({ path, body: JSON.parse(String(init.body)) });
    const answer = answers[path]?.() ?? {};
    return typeof answer === "number" ? Response.json({ error: "Für die Live-Ansicht ist kein Browserdienst eingerichtet." }, { status: answer }) : Response.json({ ...page, ...answer });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const inputs = () => calls.filter(c => c.path === "eingabe").flatMap(c => c.body.eingaben);

it("shows nothing without an open page or without a browser service", async () => {
  answers.sicht = () => ({ offen: false, bild: null });
  const { container, rerender } = render(<BrowserCard sitzung="shop" onFertig={() => {}} />);
  await waitFor(() => expect(calls).toHaveLength(1)); expect(container).toBeEmptyDOMElement();
  answers.sicht = () => 404; rerender(<BrowserCard sitzung="other" live onFertig={() => {}} />);
  await waitFor(() => expect(calls).toHaveLength(2)); expect(container).toBeEmptyDOMElement();
});
it("hands over the wheel, passes clicks and keys on, and gives it back", async () => {
  const user = userEvent.setup(), done = vi.fn(); let field: BrowserView["feld"] = null;
  answers.eingabe = () => ({ feld: field });
  render(<BrowserCard sitzung="shop" uebergabe={handover} onFertig={done} />);
  expect(screen.getByRole("heading", { name: "Lukas braucht dich im Browser" })).toBeInTheDocument(); expect(screen.getByText("Melde dich bitte an.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Steuer übernehmen" }));
  await waitFor(() => expect(calls.find(c => c.path === "uebernahme")?.body).toMatchObject({ sitzung: "shop", an: true }));
  const area = await screen.findByRole("application"); await waitFor(() => expect(area.querySelector("img")).not.toBeNull());
  expect(screen.getByRole("textbox", { name: "Text für die Seite" })).toBeDisabled();

  field = { art: "password", name: "Passwort", geheim: true };
  fireEvent.pointerDown(area, { button: 0, pointerType: "mouse" }); fireEvent.pointerUp(area, { button: 0, pointerType: "mouse" });
  await waitFor(() => expect(inputs()[0]).toMatchObject({ art: "klick" }));
  const typed = await screen.findByLabelText("Passwort"); expect(typed).toHaveAttribute("type", "password");
  area.focus(); fireEvent.keyDown(area, { key: "x" }); fireEvent.keyDown(area, { key: "Escape" }); fireEvent.keyDown(area, { key: "c", ctrlKey: true });
  await user.type(typed, "geheim"); await user.click(screen.getByRole("button", { name: "Enter" }));
  await waitFor(() => expect(inputs().slice(1)).toEqual([{ art: "text", text: "x" }, { art: "taste", taste: "Escape" }, { art: "text", text: "geheim" }, { art: "taste", taste: "Enter" }]));
  expect(typed).toHaveValue(""); expect(done).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Fertig" }));
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  expect(calls.filter(c => c.path === "uebernahme").map(c => c.body.an)).toEqual([true, false]);
  expect(screen.queryByRole("application")).toBeNull();
});
it("opens the page Lukas named when the browser is still empty", async () => {
  const user = userEvent.setup(); let empty = true;
  answers.sicht = () => ({ offen: false, bild: null }); answers.uebernahme = () => empty ? { url: "about:blank", bild: null } : {};
  const { unmount } = render(<BrowserCard sitzung="shop" uebergabe={{ ...handover, seite: "https://www.example.com/login" }} onFertig={() => {}} />);
  expect(screen.getByText("example.com")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Steuer übernehmen" }));
  await waitFor(() => expect(inputs()).toEqual([{ art: "gehe", url: "https://www.example.com/login" }]));
  unmount(); calls = []; empty = false;
  render(<BrowserCard sitzung="shop" uebergabe={{ ...handover, seite: "https://www.example.com/login" }} onFertig={() => {}} />);
  await user.click(screen.getByRole("button", { name: "Steuer übernehmen" })); await screen.findByRole("application");
  await waitFor(() => expect(calls.some(c => c.path === "uebernahme")).toBe(true)); expect(inputs()).toEqual([]);
});
it("says so when the wheel went back to Lukas in the meantime", async () => {
  const user = userEvent.setup(); answers.eingabe = () => ({ ok: false, offen: undefined, abgelaufen: true });
  render(<BrowserCard sitzung="shop" uebergabe={handover} onFertig={() => {}} />);
  await user.click(screen.getByRole("button", { name: "Steuer übernehmen" }));
  const area = await screen.findByRole("application"); await waitFor(() => expect(area.querySelector("img")).not.toBeNull());
  fireEvent.pointerDown(area, { button: 0, pointerType: "mouse" }); fireEvent.pointerUp(area, { button: 0, pointerType: "mouse" });
  await user.click(await screen.findByRole("button", { name: "Wieder übernehmen" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Wieder übernehmen" })).toBeNull());
  expect(calls.filter(c => c.path === "uebernahme")).toHaveLength(2);
});
it("returns the wheel when the conversation is left", async () => {
  const user = userEvent.setup(); const { unmount } = render(<BrowserCard sitzung="shop" uebergabe={handover} onFertig={() => {}} />);
  await user.click(screen.getByRole("button", { name: "Steuer übernehmen" })); await screen.findByRole("application"); unmount();
  await waitFor(() => expect(calls.at(-1)).toMatchObject({ path: "uebernahme", body: { an: false } }));
});
