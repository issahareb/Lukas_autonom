// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Phone from "./phone";

const contact = { id: 7, nummer: "4915112345678", name: "Max Muster", stufe: "oeffentlich", darfAngerufenWerden: true,
  aufnahmeZustimmung: true, aufnahmeQuelle: "homepage", aufnahmeBestaetigtAm: "2026-10-04T10:00:00Z" };
function setup(numbers: unknown[] = [], callsValue: unknown[] = [], callbacks: Array<Record<string, unknown>> = [], businessCall = false) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/stornieren")) callbacks.forEach(r => { r.status = "storniert"; });
    const body = String(url).endsWith("/rueckrufe") ? callbacks : String(url).endsWith("/telnyx") ? {} : String(url).endsWith("/sms") ? { sms: [], bereit: false }
      : { nummern: numbers, anrufe: callsValue, bereit: { webhook: true, anrufen: true, businessCall }, anbieter: "telnyx" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}
describe("Telefonkontakte", () => {
  it("shows a private receiver only when enabled and never arms it on render", async () => {
    const calls = setup([], [], [], true);
    render(<Phone />);
    await screen.findByText("Geschäftsnummer bei Apple bestätigen");
    expect(calls.some(c => c.url.endsWith("/business-call"))).toBe(false);
  });

  it("does not count unconfirmed old calls as ongoing conversations", async () => {
    setup([contact], [
      { id: 1, nummer: contact.nummer, richtung: "ausgehend", ergebnis: "unbekannt", createdAt: "2026-10-04T10:05:00Z" },
      { id: 2, nummer: contact.nummer, richtung: "eingehend", ergebnis: "unbekannt", createdAt: "2026-10-04T11:05:00Z" },
    ]);
    render(<Phone />);
    await screen.findByText("Dein direkter Draht");
    expect(screen.queryByText("Geschäftsnummer bei Apple bestätigen")).toBeNull();
    expect(screen.queryByText(/Gespräche laufen|Gespräch läuft|Anrufe laufen/)).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: /Anrufe/ }));
    expect(screen.queryByRole("region", { name: "Laufende Anrufe" })).toBeNull();
    expect(screen.getAllByText("Aktueller Status nicht bestätigt")).toHaveLength(2);
  });
  it("Stores names and explicit recording consent separately from call sharing", async () => {
    const calls = setup();
    render(<Phone />);
    await userEvent.click(screen.getByRole("button", { name: "Kontakt hinzufügen" }));
    await userEvent.type(screen.getByLabelText("Telefonnummer"), "+4915112345678");
    await userEvent.type(screen.getByLabelText("Kontaktname"), "Max Muster");
    expect(screen.getByLabelText(/Zustimmung zur Gesprächsaufzeichnung/)).toHaveValue("");
    await userEvent.selectOptions(screen.getByLabelText(/Zustimmung zur Gesprächsaufzeichnung/), "email");
    expect(screen.getByLabelText(/Schriftliche Zustimmung zum Live-Mithören/)).toHaveValue("");
    await userEvent.selectOptions(screen.getByLabelText(/Schriftliche Zustimmung zum Live-Mithören/), "homepage");
    await userEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));
    await waitFor(() => expect(calls.some(c => c.init?.method === "POST")).toBe(true));
    const saved = JSON.parse(String(calls.find(c => c.init?.method === "POST")?.init?.body));
    expect(saved).toMatchObject({ name: "Max Muster", aufnahmeZustimmung: true, aufnahmeQuelle: "email", darfAngerufenWerden: false, mithoerenZustimmung: true, mithoerenQuelle: "homepage" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("can withdraw the consent of an existing contact", async () => {
    const calls = setup([contact]);
    render(<Phone />);
    await screen.findAllByText("Max Muster");
    await userEvent.click(screen.getByText("Kontakt bearbeiten"));
    await userEvent.selectOptions(screen.getByLabelText(/Zustimmung zur Gesprächsaufzeichnung/), "");
    await waitFor(() => expect(calls.some(c => c.init?.method === "PATCH")).toBe(true));
    const patch = calls.find(c => c.init?.method === "PATCH")!;
    expect(patch.url).toBe("/api/lukas/telefon/7");
    expect(JSON.parse(String(patch.init?.body))).toEqual({ aufnahmeZustimmung: false, aufnahmeQuelle: "" });
    expect(calls.some(c => c.url.includes("testanruf"))).toBe(false);
  });
  it("shows recordings only after confirmed completion and loads them only on click", async () => {
    const calls = setup([contact], [{ id: 12, nummer: contact.nummer, richtung: "ausgehend", ergebnis: "beendet", createdAt: "2026-10-04T10:05:00Z", aufnahmeStatus: "completed", aufnahmeDauer: 34 }]);
    render(<Phone />);
    await userEvent.click(await screen.findByRole("tab", { name: /Aufnahmen/ }));
    expect(await screen.findByRole("button", { name: /Aufnahme anhören/ })).toBeEnabled();
    expect(calls.some(c => c.url.endsWith("/aufnahme"))).toBe(false);
  });
  it("shows compact contacts, searches through non-shown contacts and reaches recordings directly", async () => {
    setup(Array.from({ length: 25 }, (_, i) => ({ ...contact, id: i + 1, name: `Kontakt ${i + 1}`, nummer: `4915112300${i + 1}` })), [{ id: 90, nummer: contact.nummer, richtung: "ausgehend", ergebnis: "beendet", createdAt: "2026-10-04T10:05:00Z", aufnahmeStatus: "completed" }]);
    render(<Phone />);
    await screen.findByRole("heading", { name: "Kontakt 1" });
    expect(screen.queryByRole("heading", { name: "Kontakt 25" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Kontaktname" })).toBeNull();
    expect(screen.queryByText(/Telnyx · Ein/)).toBeNull();
    await userEvent.type(screen.getByRole("searchbox"), "Kontakt 25");
    expect(screen.getByRole("heading", { name: "Kontakt 25" })).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: /Aufnahmen/ }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("button", { name: /Aufnahme anhören/ })).toBeVisible();
  });
});

it("Shows due calls and cancels them without triggering a call", async () => {
  localStorage.setItem("lukas_token", "test-owner");
  const calls = setup([contact], [], [{ id: "callback-test", kontakt_id: 7, status: "geplant", faellig_am: "2026-10-26T18:00:00Z", ergebnis: "" }]);
  render(<Phone />);
  await userEvent.click(screen.getByRole("tab", { name: "Rückrufe" }));
  const cancel = await screen.findByRole("button", { name: "Rückruf stornieren" });
  await userEvent.click(cancel);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Rückruf stornieren" })).toBeNull());
  expect(screen.getByText(/storniert/)).toBeVisible();
  const request = calls.find(c => c.url.endsWith("/callback-test/stornieren"));
  expect(request?.init?.method).toBe("POST");
  expect((request?.init?.headers as Record<string, string>).Authorization).toBe("Bearer test-owner");
  expect(calls.some(c => c.url.includes("testanruf"))).toBe(false);
  localStorage.removeItem("lukas_token");
});
