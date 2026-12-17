// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Firmenwissen einlesen: Webseite, Datei oder Text → Vorschau → speichern.
 *
 * Teuer wird es, wenn abgewaehlte Eintraege trotzdem gespeichert werden,
 * wenn die Quelle falsch mitgeschickt wird (dann weiss niemand mehr, woher
 * ein Preis stammt), oder wenn eine zu grosse Datei still abgeschnitten wird.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FirmenwissenImport } from "./firmenwissen-import";
import { serverAttrappe } from "@/test/server-attrappe";

const vorschlaege = [
  { titel: "Website-Paket Start", inhalt: "Ab 990 €, Lieferung in zwei Wochen.", bereich: "angebot" },
  { titel: "Über uns", inhalt: "x".repeat(300), bereich: "firma" },
];

describe("FirmenwissenImport", () => {
  it("liest Text ein und speichert nur die angehakten Einträge", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/firmenwissen/import/vorschau") return { body: { vorschlaege } };
      if (r.pfad === "/lukas/firmenwissen/import") return { body: { gespeichert: 1, fehler: ["Über uns: doppelt"] } };
      return undefined;
    });
    const fertig = vi.fn();
    render(<FirmenwissenImport onFertig={fertig} />);
    expect(screen.getByRole("tab", { name: /Text/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /Einlesen/ })).toBeDisabled();

    await userEvent.type(screen.getByLabelText("Firmenwissen als Text"), "Wir bauen Websites.");
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    await screen.findByText("2 Einträge erkannt", { exact: false });
    expect(rufe[0].body).toEqual({ art: "text", text: "Wir bauen Websites." });
    expect(screen.getByText("Angebot & Preise")).toBeInTheDocument();
    expect(screen.getByText(/x+ …/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: /Über uns/ }));
    await userEvent.click(screen.getByRole("button", { name: /1 speichern/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("1 Einträge gespeichert. Übersprungen: Über uns: doppelt");
    const post = rufe.find((r) => r.pfad === "/lukas/firmenwissen/import")!;
    expect(post.body).toEqual({ eintraege: [vorschlaege[0]], quelle: "text" });
    expect(fertig).toHaveBeenCalledWith(1);
  });

  it("startet mit der Webseite, wenn eine Adresse bekannt ist, und schickt sie als Quelle mit", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad.endsWith("/vorschau")) return { body: { vorschlaege: vorschlaege.slice(0, 1) } };
      return { body: { gespeichert: 1, fehler: [] } };
    });
    render(<FirmenwissenImport startUrl="https://beispiel.de" />);
    expect(screen.getByLabelText("Adresse der Webseite")).toHaveValue("https://beispiel.de");
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    await userEvent.click(await screen.findByRole("button", { name: /1 speichern/ }));
    await screen.findByRole("status");
    expect(rufe[0].body).toEqual({ art: "url", url: "https://beispiel.de" });
    expect(rufe[1].body).toMatchObject({ quelle: "url", quelleDetail: "https://beispiel.de" });
  });

  it("liest eine Datei im Browser und lehnt zu große ab", async () => {
    const rufe = serverAttrappe((r) => (r.pfad.endsWith("/vorschau") ? { body: { vorschlaege } } : undefined));
    const { container } = render(<FirmenwissenImport />);
    await userEvent.click(screen.getByRole("tab", { name: /Datei/ }));
    const feld = container.querySelector('input[type="file"]') as HTMLInputElement;

    const riesig = new File(["x"], "riesig.txt");
    Object.defineProperty(riesig, "size", { value: 6 * 1024 * 1024 });
    fireEvent.change(feld, { target: { files: [riesig] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("zu groß (höchstens 5 MB)");

    fireEvent.change(feld, { target: { files: [new File(["Preise: 990 €"], "preise.md")] } });
    await screen.findByRole("button", { name: /preise\.md/ });
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    await screen.findByText(/2 Einträge erkannt/);
    expect(rufe[0].body).toEqual({ art: "datei", text: "Preise: 990 €", dateiname: "preise.md" });
    await userEvent.click(screen.getByRole("button", { name: "Zurück" }));
    expect(screen.getByRole("button", { name: /Einlesen/ })).toBeInTheDocument();
  });

  it("zeigt den Fehler des Servers, statt still nichts zu tun", async () => {
    serverAttrappe(() => ({ status: 400, body: { error: "Nur http- und https-Adressen" } }));
    render(<FirmenwissenImport startUrl="ftp://alt.de" />);
    await userEvent.click(screen.getByRole("button", { name: /Einlesen/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nur http- und https-Adressen");
  });
});
