// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * It becomes more expensive if you get through without a name, if the profile is only saved at the
 * end (reload = everything away), if private individuals are asked for company knowledge, or if a
 * rejected conclusion still releases the app.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Setup from "./setup-wizard";
import { serverMock } from "@/test/mock-server";
import type { SetupStatus } from "@/lib/lukas-api";

const stand: SetupStatus = {
  eingerichtet: false,
  profil: null,
  urheber: { name: "Issa Hareb", portfolio: "https://issahareb.me", portfolioKurz: "issahareb.me", zeile: "" },
  anbieter: ["chatgpt"],
  bereiche: ["firma"],
  firmenwissen: 0,
  telefon: { eingerichtet: false },
};

const next = () => userEvent.click(screen.getByRole("button", { name: /^Weiter/ }));

/** The suggested amount must not be selected. Skipping approves nothing. */
const laterBudget = async () => {
  await screen.findByText("Wie viel darf ich allein ausgeben?");
  expect(screen.queryByRole("radio", { checked: true })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Später festlegen/ }));
};

describe("Einrichtung", () => {
  // Seven animated steps with typed input need more than the default five seconds on a busy machine.
  it("guides self-employed people through all steps and saves the profile on the go", async () => {
    const user = userEvent.setup();
    const calls = serverMock((r) => {
      if (r.pfad === "/lukas/firmenwissen/import/vorschau") return { body: { vorschlaege: [{ titel: "Preise", inhalt: "990 €", bereich: "angebot" }] } };
      if (r.pfad === "/lukas/firmenwissen/import") return { body: { gespeichert: 1, fehler: [] } };
      return { body: {} };
    });
    const done = vi.fn();
    render(<Setup stand={stand} onFertig={done} />);

    expect(screen.getByText("Hallo. Ich bin Lukas.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Issa Hareb/ })).toHaveAttribute("href", "https://issahareb.me");
    fireEvent.keyDown(window, { key: "Enter" });

    expect(await screen.findByText("Wie heißt du?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Weiter/ })).toBeDisabled();
    await user.type(screen.getByPlaceholderText("Dein Name"), "Anna Berg");
    expect(screen.getByText(/Freut mich, Anna/)).toBeInTheDocument();
    await next();

    expect(await screen.findByText("Wie bist du unterwegs?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Weiter/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /Selbstständig/ }));
    // Exercise both typing and pasting. Keep checking the exact persisted values.
    await user.click(screen.getByPlaceholderText("Firma (optional)"));
    await user.paste("Berg Design");
    await user.click(screen.getByPlaceholderText("Website (optional)"));
    await user.paste("https://berg.de");
    await next();

    expect(await screen.findByText("Womit soll ich denken?")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Später verbinden/ }));
    await laterBudget();

    await screen.findByText("Erinnerungen mitbringen?");
    expect(calls.some((r) => r.methode === "PUT" && r.pfad === "/lukas/work-budget")).toBe(false);
    const put = calls.find((r) => r.methode === "PUT")!;
    expect(put.pfad).toBe("/lukas/profil");
    expect(put.body).toMatchObject({ name: "Anna Berg", art: "selbststaendig", firma: "Berg Design", website: "https://berg.de" });
    await user.click(screen.getByRole("button", { name: /Überspringen/ }));

    expect(await screen.findByText("Was soll ich über Berg Design wissen?")).toBeInTheDocument();
    expect(screen.getByLabelText("Adresse der Webseite")).toHaveValue("https://berg.de");
    await user.click(screen.getByRole("button", { name: /Einlesen/ }));
    await user.click(await screen.findByRole("button", { name: /1 speichern/ }));
    await screen.findByRole("status");
    await next();

    expect(await screen.findByText("Alles bereit, Anna.")).toBeInTheDocument();
    expect(screen.getByText("Selbstständig · Berg Design")).toBeInTheDocument();
    expect(screen.getByText("1 Einträge Firmenwissen")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Zu Lukas/ }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls.find((r) => r.pfad === "/lukas/einrichtung/abschliessen")).toMatchObject({ methode: "POST", body: { name: "Anna Berg" } });
  }, 20_000);

  it("does not ask private individuals for company knowledge and does not release the app if rejected", async () => {
    serverMock((r) => (r.pfad === "/lukas/einrichtung/abschliessen" ? { status: 400, body: { error: "Name fehlt" } } : { body: {} }));
    const done = vi.fn();
    render(<Setup stand={{ ...stand, profil: { name: "Ben", art: "privat", firma: null, branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: false } }} onFertig={done} />);
    await userEvent.click(screen.getByRole("button", { name: /Los geht/ }));
    expect(await screen.findByPlaceholderText("Dein Name")).toHaveValue("Ben");
    await next();
    await screen.findByText("Wie bist du unterwegs?");
    expect(screen.getByRole("button", { name: /Privatperson/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByPlaceholderText("Firma (optional)")).not.toBeInTheDocument();
    await next();
    await userEvent.click(await screen.findByRole("button", { name: /Später verbinden/ }));
    await laterBudget();
    await screen.findByText("Erinnerungen mitbringen?");
    await userEvent.click(screen.getByRole("button", { name: /Überspringen/ }));

    expect(await screen.findByText("Alles bereit, Ben.")).toBeInTheDocument();
    expect(screen.getByText("Privat")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zu Lukas/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Name fehlt");
    expect(done).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /Zurück/ }));
    expect(await screen.findByText("Erinnerungen mitbringen?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zurück/ }));
    expect(await screen.findByText("Wie viel darf ich allein ausgeben?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zurück/ }));
    expect(await screen.findByText("Womit soll ich denken?")).toBeInTheDocument();
  });

  it("Stay with the step if the profile cannot be saved", async () => {
    serverMock((r) => (r.methode === "PUT" ? { status: 500, body: { error: "Datenbank nicht erreichbar" } } : { body: {} }));
    render(<Setup stand={stand} onFertig={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /Los geht/ }));
    await userEvent.type(await screen.findByPlaceholderText("Dein Name"), "Cem{Enter}");
    await screen.findByText("Wie bist du unterwegs?");
    await userEvent.click(screen.getByRole("button", { name: /Privatperson/ }));
    await next();
    expect(await screen.findByRole("alert")).toHaveTextContent("Datenbank nicht erreichbar");
    expect(screen.getByText("Wie bist du unterwegs?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Zurück/ }));
    expect(await screen.findByText("Wie heißt du?")).toBeInTheDocument();
  });

  it("asks after each successful import and keeps the total when switching AIs", async () => {
    let reject = true;
    const calls = serverMock((r) => {
      if (r.pfad === "/lukas/erinnerungen/vorschau") {
        const { text } = r.body as { text: string };
        return { body: { vorschlaege: [{ inhalt: text, kategorie: "personal", wichtigkeit: 8 }] } };
      }
      if (r.pfad === "/lukas/erinnerungen/import") {
        return reject ? { status: 400, body: { error: "Speichern fehlgeschlagen" } } : { body: { gespeichert: 1 } };
      }
      return { body: {} };
    });
    render(<Setup stand={{ ...stand, profil: { name: "Ben", art: "privat", firma: null, branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: false } }} onFertig={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Los geht/ }));
    expect(await screen.findByPlaceholderText("Dein Name")).toHaveValue("Ben");
    await next();
    await screen.findByText("Wie bist du unterwegs?");
    await next();
    await userEvent.click(await screen.findByRole("button", { name: /Später verbinden/ }));
    await laterBudget();
    await screen.findByText("Erinnerungen mitbringen?");
    await userEvent.click(screen.getByText("ChatGPT"));
    expect(screen.getByRole("button", { name: /Überspringen/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /In Erinnerungen aufteilen/ })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "- Heißt Ben");
    await next();
    await userEvent.click(await screen.findByRole("button", { name: /1 übernehmen/ }));
    await screen.findByRole("alert");
    const another = /Erinnerungen von einer anderen KI übernehmen/;
    expect(screen.queryByRole("heading", { name: another })).not.toBeInTheDocument();
    reject = false;
    await userEvent.click(await screen.findByRole("button", { name: /1 übernehmen/ }));
    await screen.findByRole("heading", { name: another });
    expect(screen.queryByRole("button", { name: /^(Weiter|Überspringen)/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Ja, weitere KI/ }));
    expect(screen.getByRole("button", { name: /ChatGPT: bereits übernommen/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Claude" }));
    const field = screen.getByLabelText(/Antwort hier einfügen/);
    expect(field).toHaveValue("");
    await userEvent.type(field, "- Mag Tee");
    await next();
    await userEvent.click(await screen.findByRole("button", { name: /1 übernehmen/ }));
    await screen.findByRole("heading", { name: another });
    await userEvent.click(await screen.findByRole("button", { name: /Nein, weiter/ }));
    expect(await screen.findByText("Alles bereit, Ben.")).toBeInTheDocument();
    expect(screen.getByText("2 Erinnerungen mitgebracht")).toBeInTheDocument();
    const submitted = calls.filter((r) => r.pfad === "/lukas/erinnerungen/import").map((r) => r.body);
    expect(submitted).toMatchObject([
      { anbieter: "chatgpt", eintraege: [{ inhalt: "- Heißt Ben" }] },
      { anbieter: "chatgpt", eintraege: [{ inhalt: "- Heißt Ben" }] },
      { anbieter: "claude", eintraege: [{ inhalt: "- Mag Tee" }] },
    ]);
  }, 20_000);

  it("approves the monthly amount only with an explicit click and stays on the step if saving fails", async () => {
    let reject = true;
    const answer = (monthlyUsd: number | null) => ({ body: { status: monthlyUsd ? "available" : "missing", monthlyUsd, dailyUsd: null, suggestedUsd: 20 } });
    const calls = serverMock((r) => {
      if (r.pfad !== "/lukas/work-budget") return { body: {} };
      if (r.methode === "GET") return answer(null);
      if (reject) return { status: 503, body: { error: "Das Budget konnte nicht gespeichert werden." } };
      return answer((r.body as { monthlyUsd: number }).monthlyUsd);
    });
    const saved = () => calls.filter((r) => r.methode === "PUT" && r.pfad === "/lukas/work-budget").map((r) => r.body);
    render(<Setup stand={{ ...stand, profil: { name: "Ben", art: "privat", firma: null, branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: false } }} onFertig={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Los geht/ }));
    await screen.findByPlaceholderText("Dein Name");
    await next();
    await screen.findByText("Wie bist du unterwegs?");
    await next();
    await userEvent.click(await screen.findByRole("button", { name: /Später verbinden/ }));
    await userEvent.click(await screen.findByRole("radio", { name: /20.*Vorschlag/ }));
    expect(saved()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: /20.* im Monat erlauben/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Das Budget konnte nicht gespeichert werden.");
    reject = false;
    await userEvent.click(screen.getByRole("radio", { name: "Eigener Betrag" }));
    expect(screen.getByRole("button", { name: /^Weiter/ })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Betrag pro Monat in US-Dollar"), "7,50");
    await userEvent.click(screen.getByRole("button", { name: /7,50.* im Monat erlauben/ }));
    await screen.findByText("Erinnerungen mitbringen?");
    expect(saved()).toEqual([{ monthlyUsd: 20, dailyUsd: null }, { monthlyUsd: 7.5, dailyUsd: null }]);
    await userEvent.click(screen.getByRole("button", { name: /Überspringen/ }));
    expect(await screen.findByText(/7,50.*im Monat für selbstständige Arbeit/)).toBeInTheDocument();
  }, 20_000);
});
