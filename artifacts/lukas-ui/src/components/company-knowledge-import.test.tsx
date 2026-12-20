// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Read in company knowledge: website, file or text → preview → save. It becomes expensive if
 * selected entries are still stored, if the source is sent incorrectly (then no one knows where a
 * price comes from), or if a file that is too large is cut off silently.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FirmenwissenImport as CompanyKnowledgeImport } from "./company-knowledge-import";
import { serverAttrappe as serverMock } from "@/test/mock-server";

const proposals = [
  { titel: "Website-Paket Start", inhalt: "Ab 990 €, Lieferung in zwei Wochen.", bereich: "angebot" },
  { titel: "Über uns", inhalt: "x".repeat(300), bereich: "firma" },
];

describe("FirmenwissenImport", () => {
  it("reads text and saves only the hooked entries", async () => {
    const calls = serverMock((r) => {
      if (r.pfad === "/lukas/firmenwissen/import/vorschau") return { body: { vorschlaege: proposals } };
      if (r.pfad === "/lukas/firmenwissen/import") return { body: { gespeichert: 1, fehler: ["Über uns: doppelt"] } };
      return undefined;
    });
    const done = vi.fn();
    render(<CompanyKnowledgeImport onFertig={done} />);
    expect(screen.getByRole("tab", { name: /Text/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /Einlesen/ })).toBeDisabled();

    await userEvent.type(screen.getByLabelText("Firmenwissen als Text"), "Wir bauen Websites.");
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    await screen.findByText("2 Einträge erkannt", { exact: false });
    expect(calls[0].body).toEqual({ art: "text", text: "Wir bauen Websites." });
    expect(screen.getByText("Angebot & Preise")).toBeInTheDocument();
    expect(screen.getByText(/x+ …/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: /Über uns/ }));
    await userEvent.click(screen.getByRole("button", { name: /1 speichern/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("1 Einträge gespeichert. Übersprungen: Über uns: doppelt");
    const post = calls.find((r) => r.pfad === "/lukas/firmenwissen/import")!;
    expect(post.body).toEqual({ eintraege: [proposals[0]], quelle: "text" });
    expect(done).toHaveBeenCalledWith(1);
  });

  it("starts with the website when an address is known and sends it as a source", async () => {
    const calls = serverMock((r) => {
      if (r.pfad.endsWith("/vorschau")) return { body: { vorschlaege: proposals.slice(0, 1) } };
      return { body: { gespeichert: 1, fehler: [] } };
    });
    render(<CompanyKnowledgeImport startUrl="https://beispiel.de" />);
    expect(screen.getByLabelText("Adresse der Webseite")).toHaveValue("https://beispiel.de");
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    await userEvent.click(await screen.findByRole("button", { name: /1 speichern/ }));
    await screen.findByRole("status");
    expect(calls[0].body).toEqual({ art: "url", url: "https://beispiel.de" });
    expect(calls[1].body).toMatchObject({ quelle: "url", quelleDetail: "https://beispiel.de" });
  });

  it("Reads a file in the browser and rejects too large", async () => {
    const calls = serverMock((r) => (r.pfad.endsWith("/vorschau") ? { body: { vorschlaege: proposals } } : undefined));
    const { container } = render(<CompanyKnowledgeImport />);
    await userEvent.click(screen.getByRole("tab", { name: /Datei/ }));
    const field = container.querySelector('input[type="file"]') as HTMLInputElement;

    const large = new File(["x"], "riesig.txt");
    Object.defineProperty(large, "size", { value: 6 * 1024 * 1024 });
    fireEvent.change(field, { target: { files: [large] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("zu groß (höchstens 5 MB)");

    fireEvent.change(field, { target: { files: [new File(["Preise: 990 €"], "preise.md")] } });
    await screen.findByRole("button", { name: /preise\.md/ });
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    await screen.findByText(/2 Einträge erkannt/);
    expect(calls[0].body).toEqual({ art: "datei", text: "Preise: 990 €", dateiname: "preise.md" });
    await userEvent.click(screen.getByRole("button", { name: "Zurück" }));
    expect(screen.getByRole("button", { name: /Einlesen/ })).toBeInTheDocument();
  });

  it("shows the error of the server instead of silently doing nothing", async () => {
    serverMock(() => ({ status: 400, body: { error: "Nur http- und https-Adressen" } }));
    render(<CompanyKnowledgeImport startUrl="ftp://alt.de" />);
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nur http- und https-Adressen");
  });
});
