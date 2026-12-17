// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Der Einrichtungsassistent beim ersten Start.
 *
 * Teuer wird es, wenn man ohne Namen durchkommt, wenn das Profil erst am
 * Ende gespeichert wird (Neuladen = alles weg), wenn Privatleute nach
 * Firmenwissen gefragt werden, oder wenn ein abgelehnter Abschluss trotzdem
 * die App freigibt.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Einrichtung from "./einrichtung";
import { serverAttrappe } from "@/test/server-attrappe";
import type { EinrichtungsStand } from "@/lib/lukas-api";

const stand: EinrichtungsStand = {
  eingerichtet: false,
  profil: null,
  urheber: { name: "Issa Hareb", portfolio: "https://issahareb.me", portfolioKurz: "issahareb.me", zeile: "" },
  anbieter: ["chatgpt"],
  bereiche: ["firma"],
  firmenwissen: 0,
  telefon: { eingerichtet: false },
};

const weiter = () => userEvent.click(screen.getByRole("button", { name: /^Weiter/ }));

describe("Einrichtung", () => {
  it("führt Selbstständige durch alle Schritte und speichert das Profil unterwegs", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/firmenwissen/import/vorschau") return { body: { vorschlaege: [{ titel: "Preise", inhalt: "990 €", bereich: "angebot" }] } };
      if (r.pfad === "/lukas/firmenwissen/import") return { body: { gespeichert: 1, fehler: [] } };
      return { body: {} };
    });
    const fertig = vi.fn();
    render(<Einrichtung stand={stand} onFertig={fertig} />);

    expect(screen.getByText("Hallo. Ich bin Lukas.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Issa Hareb/ })).toHaveAttribute("href", "https://issahareb.me");
    fireEvent.keyDown(window, { key: "Enter" });

    expect(await screen.findByText("Wie heißt du?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Weiter/ })).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText("Dein Name"), "Anna Berg");
    expect(screen.getByText(/Freut mich, Anna/)).toBeInTheDocument();
    await weiter();

    expect(await screen.findByText("Wie bist du unterwegs?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Weiter/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /Selbstständig/ }));
    await userEvent.type(screen.getByPlaceholderText("Firma (optional)"), "Berg Design");
    await userEvent.type(screen.getByPlaceholderText("Website (optional)"), "https://berg.de");
    await weiter();

    expect(await screen.findByText("Womit soll ich denken?")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: /Später verbinden/ }));

    await screen.findByText("Erinnerungen mitbringen?");
    const put = rufe.find((r) => r.methode === "PUT")!;
    expect(put.pfad).toBe("/lukas/profil");
    expect(put.body).toMatchObject({ name: "Anna Berg", art: "selbststaendig", firma: "Berg Design", website: "https://berg.de" });
    await userEvent.click(screen.getByRole("button", { name: /Überspringen/ }));

    expect(await screen.findByText("Was soll ich über Berg Design wissen?")).toBeInTheDocument();
    expect(screen.getByLabelText("Adresse der Webseite")).toHaveValue("https://berg.de");
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    await userEvent.click(await screen.findByRole("button", { name: /1 speichern/ }));
    await screen.findByRole("status");
    await weiter();

    expect(await screen.findByText("Alles bereit, Anna.")).toBeInTheDocument();
    expect(screen.getByText("Selbstständig · Berg Design")).toBeInTheDocument();
    expect(screen.getByText("1 Einträge Firmenwissen")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zu Lukas/ }));
    await waitFor(() => expect(fertig).toHaveBeenCalled());
    expect(rufe.find((r) => r.pfad === "/lukas/einrichtung/abschliessen")).toMatchObject({ methode: "POST", body: { name: "Anna Berg" } });
  });

  it("fragt Privatleute nicht nach Firmenwissen und gibt die App bei Ablehnung nicht frei", async () => {
    serverAttrappe((r) => (r.pfad === "/lukas/einrichtung/abschliessen" ? { status: 400, body: { error: "Name fehlt" } } : { body: {} }));
    const fertig = vi.fn();
    render(<Einrichtung stand={{ ...stand, profil: { name: "Ben", art: "privat", firma: null, branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: false } }} onFertig={fertig} />);
    await userEvent.click(screen.getByRole("button", { name: /Los geht/ }));
    expect(await screen.findByPlaceholderText("Dein Name")).toHaveValue("Ben");
    await weiter();
    await screen.findByText("Wie bist du unterwegs?");
    expect(screen.getByRole("button", { name: /Privatperson/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByPlaceholderText("Firma (optional)")).not.toBeInTheDocument();
    await weiter();
    await userEvent.click(await screen.findByRole("button", { name: /Später verbinden/ }));
    await screen.findByText("Erinnerungen mitbringen?");
    await userEvent.click(screen.getByRole("button", { name: /Überspringen/ }));

    expect(await screen.findByText("Alles bereit, Ben.")).toBeInTheDocument();
    expect(screen.getByText("Privat")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zu Lukas/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Name fehlt");
    expect(fertig).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /Zurück/ }));
    expect(await screen.findByText("Erinnerungen mitbringen?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zurück/ }));
    expect(await screen.findByText("Womit soll ich denken?")).toBeInTheDocument();
  });

  it("bleibt beim Schritt, wenn das Profil nicht gespeichert werden kann", async () => {
    serverAttrappe((r) => (r.methode === "PUT" ? { status: 500, body: { error: "Datenbank nicht erreichbar" } } : { body: {} }));
    render(<Einrichtung stand={stand} onFertig={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /Los geht/ }));
    await userEvent.type(await screen.findByPlaceholderText("Dein Name"), "Cem{Enter}");
    await screen.findByText("Wie bist du unterwegs?");
    await userEvent.click(screen.getByRole("button", { name: /Privatperson/ }));
    await weiter();
    expect(await screen.findByRole("alert")).toHaveTextContent("Datenbank nicht erreichbar");
    expect(screen.getByText("Wie bist du unterwegs?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zurück/ }));
    expect(await screen.findByText("Wie heißt du?")).toBeInTheDocument();
  });

  it("macht aus Überspringen ein Weiter, sobald Erinnerungen eingefügt sind", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/erinnerungen/vorschau") return { body: { vorschlaege: [{ inhalt: "Heißt Ben", kategorie: "personal", wichtigkeit: 8 }] } };
      if (r.pfad === "/lukas/erinnerungen/import") return { body: { gespeichert: 1 } };
      return { body: {} };
    });
    render(<Einrichtung stand={{ ...stand, profil: { name: "Ben", art: "privat", firma: null, branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: false } }} onFertig={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Los geht/ }));
    expect(await screen.findByPlaceholderText("Dein Name")).toHaveValue("Ben");
    await weiter();
    await screen.findByText("Wie bist du unterwegs?");
    await weiter();
    await userEvent.click(await screen.findByRole("button", { name: /Später verbinden/ }));
    await screen.findByText("Erinnerungen mitbringen?");
    await userEvent.click(screen.getByText("ChatGPT"));
    expect(screen.getByRole("button", { name: /Überspringen/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /In Erinnerungen aufteilen/ })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "- Heißt Ben");
    await weiter();
    await userEvent.click(await screen.findByRole("button", { name: /1 übernehmen/ }));
    expect(rufe.some((r) => r.pfad === "/lukas/erinnerungen/import")).toBe(true);
    await userEvent.click(await screen.findByRole("button", { name: /Nein, weiter/ }));
    expect(await screen.findByText("Alles bereit, Ben.")).toBeInTheDocument();
    expect(screen.getByText("1 Erinnerungen mitgebracht")).toBeInTheDocument();
  });
});
