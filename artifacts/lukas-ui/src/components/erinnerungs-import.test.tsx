// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Erinnerungen aus einer anderen KI holen.
 *
 * Teuer wird es, wenn mehr gespeichert wird, als in der Vorschau angehakt
 * war, wenn ein kaputter Export still verschluckt wird, oder wenn das Profil
 * aus einem Export ungefragt das eigene ueberschreibt (darum ist es
 * standardmaessig abgewaehlt).
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ErinnerungsImport } from "./erinnerungs-import";
import { serverAttrappe } from "@/test/server-attrappe";

const vorschlaege = [
  { inhalt: "Heißt Anna", kategorie: "persoenliches", wichtigkeit: 8 },
  { inhalt: "Mag keine Telefonate vor 9", kategorie: "vorlieben", wichtigkeit: 5 },
  { inhalt: "Falsch erkannt", kategorie: "sonstiges", wichtigkeit: 2 },
];

describe("ErinnerungsImport", () => {
  it("speichert nur, was in der Vorschau angehakt bleibt", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/erinnerungen/vorschau") return { body: { vorschlaege } };
      if (r.pfad === "/lukas/erinnerungen/import") return { body: { gespeichert: 2 } };
      return undefined;
    });
    const fertig = vi.fn();
    render(<ErinnerungsImport onFertig={fertig} />);

    await userEvent.click(screen.getByText("ChatGPT"));
    expect(screen.getByText(/Personalisierung/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Vorschau erstellen/ })).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "- Heißt Anna");
    await userEvent.click(screen.getByRole("button", { name: /Vorschau erstellen/ }));
    await screen.findByText("3 von 3 ausgewählt");
    expect(rufe[0].body).toEqual({ text: "- Heißt Anna", anbieter: "chatgpt" });

    await userEvent.click(screen.getByRole("checkbox", { name: /Falsch erkannt/ }));
    expect(screen.getByText("2 von 3 ausgewählt")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /2 übernehmen/ }));

    await screen.findByText(/2 Erinnerungen übernommen/);
    const post = rufe.find((r) => r.pfad === "/lukas/erinnerungen/import")!;
    expect((post.body as { eintraege: unknown[] }).eintraege).toEqual(vorschlaege.slice(0, 2));
    expect(fertig).toHaveBeenCalledWith(2);
  });

  it("schaltet alle ab und wieder an und kommt zur Eingabe zurück", async () => {
    serverAttrappe(() => ({ body: { vorschlaege } }));
    render(<ErinnerungsImport />);
    await userEvent.click(screen.getByText("Claude"));
    expect(screen.getByText(/frühere Chats durchsuchen/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "x");
    await userEvent.click(screen.getByRole("button", { name: /Vorschau erstellen/ }));
    await screen.findByText("3 von 3 ausgewählt");
    await userEvent.click(screen.getByRole("button", { name: "Keine" }));
    expect(screen.getByText("0 von 3 ausgewählt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /0 übernehmen/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Alle" }));
    expect(screen.getByText("3 von 3 ausgewählt")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Zurück" }));
    expect(screen.getByLabelText(/Antwort hier einfügen/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Andere App wählen/ }));
    expect(screen.getByText("Gemini")).toBeInTheDocument();
  });

  it("sagt es, wenn nichts gefunden wurde oder der Server ablehnt", async () => {
    let leer = true;
    serverAttrappe(() => (leer ? { body: { vorschlaege: [] } } : { status: 500, body: { error: "Modell nicht erreichbar" } }));
    render(<ErinnerungsImport />);
    await userEvent.click(screen.getByText("Sonstige"));
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "Hallo");
    await userEvent.click(screen.getByRole("button", { name: /Vorschau erstellen/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("keine Erinnerungen gefunden");
    await userEvent.click(screen.getByRole("button", { name: "Zurück" }));
    leer = false;
    await userEvent.click(screen.getByRole("button", { name: /Vorschau erstellen/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Modell nicht erreichbar"));
  });

  it("kopiert den Prompt und sagt Bescheid, wenn das nicht geht", async () => {
    serverAttrappe(() => undefined);
    const schreiben = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("verboten"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText: schreiben }, configurable: true });
    render(<ErinnerungsImport />);
    await userEvent.click(screen.getByText("Perplexity"));
    fireEvent.click(screen.getByRole("button", { name: /Kopieren/ }));
    await screen.findByText("Kopiert");
    expect(schreiben.mock.calls[0][0]).toMatch(/Nichts erfinden/);
    fireEvent.click(screen.getByRole("button", { name: /Kopiert/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Kopieren ging nicht");
  });

  it("liest einen Lukas-Export ein, das Profil aber nur auf Wunsch", async () => {
    const rufe = serverAttrappe((r) => {
      if (r.pfad === "/lukas/sicherung/import/vorschau") return { body: { uebersicht: { lukas_memories: 12, lukas_goals: 3 }, erstelltAm: "2026-12-01T10:00:00Z" } };
      if (r.pfad === "/lukas/sicherung/import") return { body: { eingelesen: { erinnerungen: 12, ziele: 3 } } };
      return undefined;
    });
    const fertig = vi.fn();
    const { container } = render(<ErinnerungsImport onFertig={fertig} />);
    await userEvent.click(screen.getByText("Lukas-Export"));
    const feld = container.querySelector('input[type="file"]') as HTMLInputElement;
    const daten = { format: "lukas-export", tabellen: {} };
    fireEvent.change(feld, { target: { files: [new File([JSON.stringify(daten)], "lukas-export.json", { type: "application/json" })] } });

    await screen.findByText(/Was soll übernommen werden/);
    expect(screen.getByRole("checkbox", { name: /Profil/ })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Erinnerungen/ })).toBeChecked();
    expect(screen.getByText("12")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: /Tagebuch/ }));
    await userEvent.click(screen.getByRole("button", { name: /Übernehmen/ }));

    await screen.findByText(/Übernommen: 12 erinnerungen, 3 ziele/);
    const post = rufe.find((r) => r.pfad === "/lukas/sicherung/import")!;
    expect(post.body).toEqual({ daten, auswahl: { erinnerungen: true, ziele: true, tagebuch: false, skills: true, firmenwissen: true, profil: false } });
    expect(fertig).toHaveBeenCalledWith(15);
  });

  it("meldet eine Export-Datei, die kein JSON ist", async () => {
    serverAttrappe(() => undefined);
    const { container } = render(<ErinnerungsImport />);
    await userEvent.click(screen.getByText("Lukas-Export"));
    const feld = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(feld, { target: { files: [new File(["{kaputt"], "x.json")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("kein gültiges JSON");
  });
});
