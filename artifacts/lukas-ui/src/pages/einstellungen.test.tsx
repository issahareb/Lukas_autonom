// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Einstellungen und der Einrichtungs-Gate davor.
 *
 * Teuer wird es, wenn der Gate bei einem Serverfehler eine leere Seite zeigt,
 * wenn Zuruecksetzen ohne das Bestaetigungswort geht, oder wenn ein
 * abgebrochener Export als "gesichert" angezeigt wird.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Einstellungen from "./einstellungen";
import { EinrichtungsGate } from "@/components/einrichtungs-gate";
import { TelefonAnleitung, TELEFON_EINRICHTEN_PROMPT } from "@/components/telefon-anleitung";
import { serverAttrappe, type Ruf } from "@/test/server-attrappe";
import { readHandoff } from "@/lib/chat-draft";

const profil = { name: "Anna Berg", art: "selbststaendig", firma: "Berg Design", branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: true };
const stand = (eingerichtet = true) => ({
  eingerichtet, profil: eingerichtet ? profil : null,
  urheber: { name: "Issa Hareb", portfolio: "https://issahareb.me", portfolioKurz: "issahareb.me", zeile: "" },
  anbieter: [], bereiche: [], firmenwissen: 0, telefon: { eingerichtet: false },
});

function mitServer(extra: (r: Ruf) => { status?: number; body?: unknown } | undefined = () => undefined, eingerichtet = true) {
  return serverAttrappe((r) => {
    const e = extra(r);
    if (e) return e;
    if (r.pfad === "/lukas/einrichtung") return { body: stand(eingerichtet) };
    if (r.pfad === "/lukas/sicherung/uebersicht") return { body: { persoenlich: { lukas_memories: 40, lukas_goals: 2, lukas_messages: 0 } } };
    if (r.pfad === "/lukas/sicherung/zuruecksetzen") return { body: { geloescht: { lukas_memories: 40, lukas_goals: 2 } } };
    return { body: {} };
  });
}

const zeige = () => render(<EinrichtungsGate><Einstellungen /></EinrichtungsGate>);

describe("EinrichtungsGate", () => {
  it("zeigt beim ersten Start den Assistenten statt der App", async () => {
    mitServer(undefined, false);
    render(<EinrichtungsGate><p>App</p></EinrichtungsGate>);
    expect(await screen.findByText("Hallo. Ich bin Lukas.")).toBeInTheDocument();
    expect(screen.queryByText("App")).not.toBeInTheDocument();
  });

  it("lässt die App durch, wenn der Stand nicht geladen werden kann", async () => {
    serverAttrappe(() => ({ status: 500, body: {} }));
    render(<EinrichtungsGate><p>App</p></EinrichtungsGate>);
    expect(await screen.findByText("App")).toBeInTheDocument();
  });
});

describe("Einstellungen", () => {
  it("lädt das Profil, speichert Änderungen und öffnet den Assistenten erneut", async () => {
    const rufe = mitServer();
    zeige();
    const name = await screen.findByLabelText("Name");
    await waitFor(() => expect(name).toHaveValue("Anna Berg"));
    expect(screen.getByLabelText("Art")).toHaveValue("selbststaendig");
    await userEvent.type(screen.getByLabelText("Ort"), "Essen");
    await userEvent.selectOptions(screen.getByLabelText("Art"), "privat");
    await userEvent.click(screen.getByRole("button", { name: /^Speichern/ }));
    expect(await screen.findByText("Gespeichert")).toBeInTheDocument();
    expect(rufe.find((r) => r.methode === "PUT")?.body).toMatchObject({ name: "Anna Berg", art: "privat", ort: "Essen" });

    await userEvent.clear(screen.getByLabelText("Name"));
    expect(screen.getByRole("button", { name: /^Speichern/ })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: /Assistent erneut/ }));
    expect(await screen.findByText("Hallo. Ich bin Lukas.")).toBeInTheDocument();
  });

  it("zeigt den Fehler, wenn das Profil nicht gespeichert werden kann", async () => {
    mitServer((r) => (r.methode === "PUT" ? { status: 400, body: { error: "Name zu lang" } } : undefined));
    zeige();
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Anna Berg"));
    await userEvent.click(screen.getByRole("button", { name: /^Speichern/ }));
    expect(await screen.findByText("Name zu lang")).toBeInTheDocument();
  });

  it("lädt den Export herunter und meldet einen abgebrochenen", async () => {
    mitServer((r) => (r.pfad === "/lukas/sicherung/export" ? { body: { format: "lukas-export" } } : undefined));
    const urlAnlegen = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: urlAnlegen, revokeObjectURL: vi.fn() });
    const klick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    zeige();
    await userEvent.click(await screen.findByRole("button", { name: /Export herunterladen/ }));
    expect(await screen.findByRole("button", { name: /Heruntergeladen/ })).toBeInTheDocument();
    expect(urlAnlegen).toHaveBeenCalled();
    expect(klick).toHaveBeenCalled();

    // Ein abgeschnittener Export ist kein JSON und darf nicht als gesichert gelten.
    vi.stubGlobal("fetch", async () => new Response("{abgeschnitten", { status: 200 }));
    klick.mockClear();
    await userEvent.click(screen.getByRole("button", { name: /Heruntergeladen/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/JSON/);
    expect(klick).not.toHaveBeenCalled();
  });

  it("setzt erst nach dem Bestätigungswort zurück und zeigt, was betroffen ist", async () => {
    const rufe = mitServer();
    zeige();
    await userEvent.click(await screen.findByRole("button", { name: /Zurücksetzen …/ }));
    expect(await screen.findByText(/Betroffen: 42 Einträge — 40 Erinnerungen, 2 Ziele/)).toBeInTheDocument();
    expect(screen.getByText(/Ohne Export gehen die Daten verloren/)).toBeInTheDocument();
    const endgueltig = screen.getByRole("button", { name: /Endgültig zurücksetzen/ });
    expect(endgueltig).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Bestätigungswort"), "zuruecksetzen");
    expect(endgueltig).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Bestätigungswort"));
    await userEvent.type(screen.getByLabelText("Bestätigungswort"), "ZURUECKSETZEN");
    await userEvent.click(endgueltig);
    expect(await screen.findByText("42 Einträge gelöscht. Lukas startet frisch.")).toBeInTheDocument();
    expect(rufe.find((r) => r.pfad === "/lukas/sicherung/zuruecksetzen")?.body).toEqual({ bestaetigung: "ZURUECKSETZEN" });
  });

  it("bricht das Zurücksetzen ab und meldet Serverfehler", async () => {
    mitServer((r) => (r.pfad === "/lukas/sicherung/zuruecksetzen" ? { status: 500, body: { error: "Sperre aktiv" } } : undefined));
    zeige();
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
  it("erklärt die Schritte und öffnet den Chat mit vorbereitetem Prompt, ohne abzuschicken", async () => {
    render(<TelefonAnleitung />);
    expect(screen.getByText("Servervariablen")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Mit Lukas einrichten/ }));
    expect(readHandoff()).toMatchObject({ mode: "draft", content: TELEFON_EINRICHTEN_PROMPT });
    expect(TELEFON_EINRICHTEN_PROMPT).toMatch(/nicht hier im Chat/);
    expect(window.location.pathname).toBe("/chat");
  });

  it("lässt in der kompakten Form die Schritte weg", () => {
    render(<TelefonAnleitung kompakt />);
    expect(screen.queryByText("Servervariablen")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Mit Lukas einrichten/ })).toBeInTheDocument();
  });
});
