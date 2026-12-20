// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The company knowledge page: what Lukas customers can say about your business. It becomes more
 * expensive when "public" is switched incorrectly (then the website chat calls internal prices),
 * when editing creates a new entry instead of changing the old one, or when deletion without
 * question happens.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import CompanyKnowledge from "./company-knowledge";
import { serverAttrappe as serverMock } from "@/test/mock-server";
import { readHandoff } from "@/lib/chat-draft";

const basis = { quelleDetail: null, reihenfolge: 0, createdAt: "2026-12-01", updatedAt: "2026-12-01" };
const entries = [
  { ...basis, id: 1, titel: "Website-Paket Start", inhalt: "Ab 990 €", bereich: "angebot", oeffentlich: true, quelle: "text" },
  { ...basis, id: 2, titel: "Einkaufspreise", inhalt: "Hosting kostet uns 4 €", bereich: "firma", oeffentlich: false, quelle: "url" },
];

function withServer(list = entries) {
  return serverMock((r) => (r.methode === "GET" && r.pfad === "/lukas/firmenwissen" ? { body: { eintraege: list } } : { body: { ok: true } }));
}

describe("Firmenwissen", () => {
  it("Shows entries with range and visibility and filters by range", async () => {
    withServer();
    render(<CompanyKnowledge />);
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

  it("never silently loses a requested retraction", async () => {
    serverMock((r) => r.methode === "GET" ? {body:{eintraege:entries}} : {status:503,body:{error:"Update unavailable"}});
    render(<CompanyKnowledge />);
    await screen.findByText("Website-Paket Start");
    await userEvent.click(screen.getByRole("button",{name:"Intern machen"}));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Intern machen"})).toBeEnabled();
  });

  it("publishes only with an explicit choice", async () => {
    const calls = withServer([]);
    render(<CompanyKnowledge />);
    await screen.findByText("Noch kein Firmenwissen");
    await userEvent.click(screen.getByRole("button", { name: /Neuer Eintrag/ }));
    await userEvent.type(screen.getByPlaceholderText(/Titel/), "Contact");
    await userEvent.type(screen.getByPlaceholderText(/Inhalt/), "Weekdays");
    await userEvent.click(screen.getByRole("checkbox", { name: /Öffentlich/ }));
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));
    await waitFor(()=>expect(calls.find(r=>r.methode==="POST")?.body).toMatchObject({oeffentlich:true}));
  });

  it("Creates a new internal entry as text", async () => {
    const calls = withServer([]);
    render(<CompanyKnowledge />);
    await screen.findByText("Noch kein Firmenwissen");
    await userEvent.click(screen.getByRole("button", { name: /Neuer Eintrag/ }));
    const save = screen.getByRole("button", { name: /Speichern/ });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText(/Titel/), "Öffnungszeiten");
    await userEvent.type(screen.getByPlaceholderText(/Inhalt/), "Mo–Fr 9–17 Uhr");
    await userEvent.selectOptions(screen.getByLabelText("Bereich"), "telefon");
    expect(screen.getByRole("checkbox", { name: /Öffentlich/ })).not.toBeChecked();
    await userEvent.click(save);
    await waitFor(() => expect(calls.some((r) => r.methode === "POST")).toBe(true));
    expect(calls.find((r) => r.methode === "POST")).toMatchObject({
      pfad: "/lukas/firmenwissen",
      body: { titel: "Öffnungszeiten", inhalt: "Mo–Fr 9–17 Uhr", bereich: "telefon", oeffentlich: false, quelle: "text" },
    });
  });

  it("edits the existing entry instead of creating a new one and shows errors", async () => {
    let fail = true;
    const calls = serverMock((r) => {
      if (r.methode === "GET") return { body: { eintraege: entries } };
      if (r.methode === "PATCH" && fail) return { status: 400, body: { error: "Titel zu lang" } };
      return { body: {} };
    });
    window.scrollTo = vi.fn();
    render(<CompanyKnowledge />);
    await screen.findByText("Website-Paket Start");
    await userEvent.click(screen.getAllByRole("button", { name: "Bearbeiten" })[0]);
    const title = screen.getByPlaceholderText(/Titel/);
    expect(title).toHaveValue("Website-Paket Start");
    await userEvent.type(title, " Plus");
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));
    expect(await screen.findByText("Titel zu lang")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));
    await waitFor(() => expect(screen.queryByPlaceholderText(/Titel/)).not.toBeInTheDocument());
    const patch = calls.filter((r) => r.methode === "PATCH").at(-1)!;
    expect(patch.pfad).toBe("/lukas/firmenwissen/1");
    expect(patch.body).toEqual({ titel: "Website-Paket Start Plus", inhalt: "Ab 990 €", bereich: "angebot", oeffentlich: true });
    expect(calls.some((r) => r.methode === "POST")).toBe(false);
  });

  it("Switches the visibility and deletes only after query", async () => {
    const calls = withServer();
    render(<CompanyKnowledge />);
    await screen.findByText("Einkaufspreise");
    // Only the internal entry (id 2) has this button.
    await userEvent.click(screen.getByRole("button", { name: "Öffentlich machen" }));
    await waitFor(() => expect(calls.some((r) => r.methode === "PATCH")).toBe(true));
    expect(calls.find((r) => r.methode === "PATCH")).toMatchObject({ pfad: "/lukas/firmenwissen/2", body: { oeffentlich: true } });

    const question = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await userEvent.click(screen.getAllByRole("button", { name: "Löschen" })[0]);
    expect(question).toHaveBeenCalledWith("„Website-Paket Start“ löschen?");
    expect(calls.some((r) => r.methode === "DELETE")).toBe(false);
    await userEvent.click(screen.getAllByRole("button", { name: "Löschen" })[0]);
    await waitFor(() => expect(calls.find((r) => r.methode === "DELETE")?.pfad).toBe("/lukas/firmenwissen/1"));
  });

  it("opens the import and chat with prepared message", async () => {
    withServer();
    render(<CompanyKnowledge />);
    await screen.findByText("Website-Paket Start");
    await userEvent.click(screen.getByRole("button", { name: /Importieren/ }));
    expect(screen.getByRole("tab", { name: /Webseite/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Schließen" }));
    await userEvent.click(screen.getByRole("button", { name: /Im Chat beibringen/ }));
    expect(readHandoff()).toMatchObject({ mode: "draft", content: expect.stringContaining("firmenwissen_speichern") });
    expect(window.location.pathname).toBe("/chat");
  });

  it("says it if the company knowledge can not be loaded", async () => {
    serverMock(() => ({ status: 500, body: {} }));
    render(<CompanyKnowledge />);
    expect(await screen.findByText("Das Firmenwissen konnte nicht geladen werden.")).toBeInTheDocument();
  });
});
