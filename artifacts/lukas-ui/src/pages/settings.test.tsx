// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * It becomes more expensive if the gate shows a blank page in the event of a server error, if
 * setting back without the confirmation word is possible, or if a cancelled export is displayed as
 * "secured".
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Settings from "./settings";
import { EinrichtungsGate as SetupGate } from "@/components/setup-gate";
import { TelefonAnleitung as PhoneGuide, TELEFON_EINRICHTEN_PROMPT as PHONE_CONFIGURE_PROMPT } from "@/components/phone-guide";
import { serverAttrappe as serverMock, type Ruf as Call } from "@/test/mock-server";
import { readHandoff } from "@/lib/chat-draft";

const profile = { name: "Anna Berg", art: "selbststaendig", firma: "Berg Design", branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: true };
const stand = (configured = true) => ({
  eingerichtet: configured, profil: configured ? profile : null,
  urheber: { name: "Issa Hareb", portfolio: "https://issahareb.me", portfolioKurz: "issahareb.me", zeile: "" },
  anbieter: [], bereiche: [], firmenwissen: 0, telefon: { eingerichtet: false },
});

function withServer(extra: (r: Call) => { status?: number; body?: unknown } | undefined = () => undefined, configured = true) {
  return serverMock((r) => {
    const e = extra(r);
    if (e) return e;
    if (r.pfad === "/lukas/einrichtung") return { body: stand(configured) };
    if (r.pfad === "/lukas/sicherung/uebersicht") return { body: { persoenlich: { lukas_memories: 40, lukas_goals: 2, lukas_messages: 0 } } };
    if (r.pfad === "/lukas/sicherung/zuruecksetzen") return { body: { geloescht: { lukas_memories: 40, lukas_goals: 2 } } };
    return { body: {} };
  });
}

const show = () => render(<SetupGate><Settings /></SetupGate>);

describe("EinrichtungsGate", () => {
  it("shows the assistant instead of the app at the first start", async () => {
    withServer(undefined, false);
    render(<SetupGate><p>App</p></SetupGate>);
    expect(await screen.findByText("Hallo. Ich bin Lukas.")).toBeInTheDocument();
    expect(screen.queryByText("App")).not.toBeInTheDocument();
  });

  it("lets the app through if the stand cannot be loaded", async () => {
    serverMock(() => ({ status: 500, body: {} }));
    render(<SetupGate><p>App</p></SetupGate>);
    expect(await screen.findByText("App")).toBeInTheDocument();
  });
});

describe("Einstellungen", () => {
  it("loads the profile, saves changes and reopens the assistant", async () => {
    const calls = withServer();
    show();
    const name = await screen.findByLabelText("Name");
    await waitFor(() => expect(name).toHaveValue("Anna Berg"));
    expect(screen.getByLabelText("Art")).toHaveValue("selbststaendig");
    await userEvent.type(screen.getByLabelText("Ort"), "Essen");
    await userEvent.selectOptions(screen.getByLabelText("Art"), "privat");
    await userEvent.click(screen.getByRole("button", { name: /^Speichern/ }));
    expect(await screen.findByText("Gespeichert")).toBeInTheDocument();
    expect(calls.find((r) => r.methode === "PUT")?.body).toMatchObject({ name: "Anna Berg", art: "privat", ort: "Essen" });

    await userEvent.clear(screen.getByLabelText("Name"));
    expect(screen.getByRole("button", { name: /^Speichern/ })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: /Assistent erneut/ }));
    expect(await screen.findByText("Hallo. Ich bin Lukas.")).toBeInTheDocument();
  });

  it("shows the error if the profile cannot be saved", async () => {
    withServer((r) => (r.methode === "PUT" ? { status: 400, body: { error: "Name zu lang" } } : undefined));
    show();
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Anna Berg"));
    await userEvent.click(screen.getByRole("button", { name: /^Speichern/ }));
    expect(await screen.findByText("Name zu lang")).toBeInTheDocument();
  });

  it("Download the export and report a cancelled", async () => {
    withServer((r) => (r.pfad === "/lukas/sicherung/export" ? { body: { format: "lukas-export" } } : undefined));
    const urlInvestments = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: urlInvestments, revokeObjectURL: vi.fn() });
    const clickValue = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Export herunterladen/ }));
    expect(await screen.findByRole("button", { name: /Heruntergeladen/ })).toBeInTheDocument();
    expect(urlInvestments).toHaveBeenCalled();
    expect(clickValue).toHaveBeenCalled();

    // A cut-off export is not a JSON and must not be considered secure.
    vi.stubGlobal("fetch", async () => new Response("{abgeschnitten", { status: 200 }));
    clickValue.mockClear();
    await userEvent.click(screen.getByRole("button", { name: /Heruntergeladen/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/JSON/);
    expect(clickValue).not.toHaveBeenCalled();
  });

  it("resets only after the confirmation word and shows what is affected", async () => {
    const calls = withServer();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Zurücksetzen …/ }));
    expect(await screen.findByText(/Betroffen: 42 Einträge — 40 Erinnerungen, 2 Ziele/)).toBeInTheDocument();
    expect(screen.getByText(/Ohne Export gehen die Daten verloren/)).toBeInTheDocument();
    const final = screen.getByRole("button", { name: /Endgültig zurücksetzen/ });
    expect(final).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Bestätigungswort"), "zuruecksetzen");
    expect(final).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Bestätigungswort"));
    await userEvent.type(screen.getByLabelText("Bestätigungswort"), "ZURUECKSETZEN");
    await userEvent.click(final);
    expect(await screen.findByText("42 Einträge gelöscht. Lukas startet frisch.")).toBeInTheDocument();
    expect(calls.find((r) => r.pfad === "/lukas/sicherung/zuruecksetzen")?.body).toEqual({ bestaetigung: "ZURUECKSETZEN" });
  });

  it("aborts the reset and reports server error", async () => {
    withServer((r) => (r.pfad === "/lukas/sicherung/zuruecksetzen" ? { status: 500, body: { error: "Sperre aktiv" } } : undefined));
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Zurücksetzen …/ }));
    await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByLabelText("Bestätigungswort")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zurücksetzen …/ }));
    await userEvent.type(screen.getByLabelText("Bestätigungswort"), "ZURUECKSETZEN");
    await userEvent.click(screen.getByRole("button", { name: /Endgültig zurücksetzen/ }));
    expect(await screen.findByText("Sperre aktiv")).toBeInTheDocument();
  });
});

describe("TelefonAnleitung", () => {
  it("explains the steps and opens the chat with prepared prompt without sending", async () => {
    render(<PhoneGuide />);
    expect(screen.getByText("Servervariablen")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Mit Lukas einrichten/ }));
    expect(readHandoff()).toMatchObject({ mode: "draft", content: PHONE_CONFIGURE_PROMPT });
    expect(PHONE_CONFIGURE_PROMPT).toMatch(/nicht hier im Chat/);
    expect(window.location.pathname).toBe("/chat");
  });

  it("omits the steps in the compact form", () => {
    render(<PhoneGuide kompakt />);
    expect(screen.queryByText("Servervariablen")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Mit Lukas einrichten/ })).toBeInTheDocument();
  });
});
