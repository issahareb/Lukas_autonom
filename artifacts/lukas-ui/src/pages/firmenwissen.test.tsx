// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Die Seite Firmenwissen: was Lukas Kunden ueber dein Geschaeft sagen darf.
 *
 * Teuer wird es, wenn "oeffentlich" falsch umgeschaltet wird (dann nennt der
 * Website-Chat interne Preise), wenn Bearbeiten einen neuen Eintrag anlegt
 * statt den alten zu aendern, oder wenn Loeschen ohne Rueckfrage passiert.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Firmenwissen from "./firmenwissen";
import { serverAttrappe } from "@/test/server-attrappe";
import { readHandoff } from "@/lib/chat-draft";

const basis = { quelleDetail: null, reihenfolge: 0, createdAt: "2026-12-01", updatedAt: "2026-12-01" };
const eintraege = [
  { ...basis, id: 1, titel: "Website-Paket Start", inhalt: "Ab 990 €", bereich: "angebot", oeffentlich: true, quelle: "text" },
  { ...basis, id: 2, titel: "Einkaufspreise", inhalt: "Hosting kostet uns 4 €", bereich: "firma", oeffentlich: false, quelle: "url" },
];

function mitServer(liste = eintraege) {
  return serverAttrappe((r) => (r.methode === "GET" && r.pfad === "/lukas/firmenwissen" ? { body: { eintraege: liste } } : { body: { ok: true } }));
}

describe("Firmenwissen", () => {
  it("zeigt Einträge mit Bereich und Sichtbarkeit und filtert nach Bereich", async () => {
    mitServer();
    render(<Firmenwissen />);
    await screen.findByText("Website-Paket Start");
    expect(screen.getByText("öffentlich")).toBeInTheDocument();
    expect(screen.getByText("intern")).toBeInTheDocument();
    expect(screen.getByText("url")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Firma/ }));
    expect(screen.queryByText("Website-Paket Start")).not.toBeInTheDocument();
    expect(screen.getByText("Einkaufspreise")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Referenzen/ }));
    expect(screen.getByText("Noch kein Firmenwissen")).toBeInTheDocument();
  });

  it("legt einen neuen Eintrag als Text an", async () => {
    const rufe = mitServer([]);
    render(<Firmenwissen />);
    await screen.findByText("Noch kein Firmenwissen");
    await userEvent.click(screen.getByRole("button", { name: /Neuer Eintrag/ }));
    const speichern = screen.getByRole("button", { name: /Speichern/ });
    expect(speichern).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText(/Titel/), "Öffnungszeiten");
    await userEvent.type(screen.getByPlaceholderText(/Inhalt/), "Mo–Fr 9–17 Uhr");
    await userEvent.selectOptions(screen.getByLabelText("Bereich"), "telefon");
    await userEvent.click(screen.getByRole("checkbox", { name: /Öffentlich/ }));
    await userEvent.click(speichern);
    await waitFor(() => expect(rufe.some((r) => r.methode === "POST")).toBe(true));
    expect(rufe.find((r) => r.methode === "POST")).toMatchObject({
      pfad: "/lukas/firmenwissen",
      body: { titel: "Öffnungszeiten", inhalt: "Mo–Fr 9–17 Uhr", bereich: "telefon", oeffentlich: false, quelle: "text" },
    });
  });

  it("bearbeitet den bestehenden Eintrag, statt einen neuen anzulegen, und zeigt Fehler", async () => {
    let fehlschlagen = true;
    const rufe = serverAttrappe((r) => {
      if (r.methode === "GET") return { body: { eintraege } };
      if (r.methode === "PATCH" && fehlschlagen) return { status: 400, body: { error: "Titel zu lang" } };
      return { body: {} };
    });
    window.scrollTo = vi.fn();
    render(<Firmenwissen />);
    await screen.findByText("Website-Paket Start");
    await userEvent.click(screen.getAllByRole("button", { name: "Bearbeiten" })[0]);
    const titel = screen.getByPlaceholderText(/Titel/);
    expect(titel).toHaveValue("Website-Paket Start");
    await userEvent.type(titel, " Plus");
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));
    expect(await screen.findByText("Titel zu lang")).toBeInTheDocument();
    fehlschlagen = false;
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));
    await waitFor(() => expect(screen.queryByPlaceholderText(/Titel/)).not.toBeInTheDocument());
    const patch = rufe.filter((r) => r.methode === "PATCH").at(-1)!;
    expect(patch.pfad).toBe("/lukas/firmenwissen/1");
    expect(patch.body).toEqual({ titel: "Website-Paket Start Plus", inhalt: "Ab 990 €", bereich: "angebot", oeffentlich: true });
    expect(rufe.some((r) => r.methode === "POST")).toBe(false);
  });

  it("schaltet die Sichtbarkeit um und löscht nur nach Rückfrage", async () => {
    const rufe = mitServer();
    render(<Firmenwissen />);
    await screen.findByText("Einkaufspreise");
    // Nur der interne Eintrag (id 2) hat diesen Knopf.
    await userEvent.click(screen.getByRole("button", { name: "Öffentlich machen" }));
    await waitFor(() => expect(rufe.some((r) => r.methode === "PATCH")).toBe(true));
    expect(rufe.find((r) => r.methode === "PATCH")).toMatchObject({ pfad: "/lukas/firmenwissen/2", body: { oeffentlich: true } });

    const frage = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await userEvent.click(screen.getAllByRole("button", { name: "Löschen" })[0]);
    expect(frage).toHaveBeenCalledWith("„Website-Paket Start“ löschen?");
    expect(rufe.some((r) => r.methode === "DELETE")).toBe(false);
    await userEvent.click(screen.getAllByRole("button", { name: "Löschen" })[0]);
    await waitFor(() => expect(rufe.find((r) => r.methode === "DELETE")?.pfad).toBe("/lukas/firmenwissen/1"));
  });

  it("öffnet den Import und den Chat mit vorbereiteter Nachricht", async () => {
    mitServer();
    render(<Firmenwissen />);
    await screen.findByText("Website-Paket Start");
    await userEvent.click(screen.getByRole("button", { name: /Importieren/ }));
    expect(screen.getByRole("tab", { name: /Webseite/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Schließen" }));
    await userEvent.click(screen.getByRole("button", { name: /Im Chat beibringen/ }));
    expect(readHandoff()).toMatchObject({ mode: "draft", content: expect.stringContaining("firmenwissen_speichern") });
    expect(window.location.pathname).toBe("/chat");
  });

  it("sagt es, wenn das Firmenwissen nicht geladen werden kann", async () => {
    serverAttrappe(() => ({ status: 500, body: {} }));
    render(<Firmenwissen />);
    expect(await screen.findByText("Das Firmenwissen konnte nicht geladen werden.")).toBeInTheDocument();
  });
});
