// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Bringing memories from another AI. It becomes more expensive when more is stored than was checked
 * in the preview, when a broken export is quietly swallowed, or when the profile from an export
 * overwrites its own unasked (which is why it is standard-selected).
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MemoryImport, partsText } from "./memory-import";
import { serverMock } from "@/test/mock-server";

const proposals = [
  { inhalt: "Heißt Anna", kategorie: "persoenliches", wichtigkeit: 8 },
  { inhalt: "Mag keine Telefonate vor 9", kategorie: "vorlieben", wichtigkeit: 5 },
  { inhalt: "Falsch erkannt", kategorie: "sonstiges", wichtigkeit: 2 },
];

describe("ErinnerungsImport", () => {
  it("Only save what is ticked in the preview.", async () => {
    const callsValue = serverMock((r) => {
      if (r.pfad === "/lukas/erinnerungen/vorschau") return { body: { vorschlaege: proposals } };
      if (r.pfad === "/lukas/erinnerungen/import") return { body: { gespeichert: 2 } };
      return undefined;
    });
    const done = vi.fn();
    render(<MemoryImport onFertig={done} />);

    await userEvent.click(screen.getByText("ChatGPT"));
    expect(screen.getByText(/Personalisierung/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ })).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "- Heißt Anna");
    await userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    await screen.findByText("3 von 3 ausgewählt");
    expect(callsValue[0].body).toEqual({ text: "- Heißt Anna", anbieter: "chatgpt" });

    await userEvent.click(screen.getByRole("checkbox", { name: /Falsch erkannt/ }));
    expect(screen.getByText("2 von 3 ausgewählt")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /2 übernehmen/ }));

    await screen.findByText(/2 Erinnerungen aus ChatGPT übernommen/);
    const post = callsValue.find((r) => r.pfad === "/lukas/erinnerungen/import")!;
    expect((post.body as { eintraege: unknown[] }).eintraege).toEqual(proposals.slice(0, 2));
    expect(done).toHaveBeenCalledWith(2);
  });

  it("Turns them all off and back to input", async () => {
    serverMock(() => ({ body: { vorschlaege: proposals } }));
    render(<MemoryImport />);
    await userEvent.click(screen.getByText("Claude"));
    expect(screen.getByText(/frühere Chats durchsuchen/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "x");
    await userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    await screen.findByText("3 von 3 ausgewählt");
    await userEvent.click(screen.getByRole("button", { name: "Keine" }));
    expect(screen.getByText("0 von 3 ausgewählt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /0 übernehmen/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Alle" }));
    expect(screen.getByText("3 von 3 ausgewählt")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Text ändern" }));
    expect(screen.getByLabelText(/Antwort hier einfügen/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Andere App wählen/ }));
    expect(screen.getByText("Gemini")).toBeInTheDocument();
  });

  it("says it if nothing was found or the server refuses", async () => {
    let leer = true;
    serverMock(() => (leer ? { body: { vorschlaege: [] } } : { status: 500, body: { error: "Modell nicht erreichbar" } }));
    render(<MemoryImport />);
    await userEvent.click(screen.getByText("Sonstige"));
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "Hallo");
    await userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("keine Erinnerungen gefunden");
    await userEvent.click(screen.getByRole("button", { name: "Text ändern" }));
    leer = false;
    await userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Modell nicht erreichbar"));
  });

  it("says what a file is when it holds no memories, and offers what can be done with it", async () => {
    let kind = "anweisung";
    const calls = serverMock(() => ({ body: { vorschlaege: [], art: kind } }));
    render(<MemoryImport />);
    await userEvent.click(screen.getByText("Claude"));
    const field = () => screen.getByLabelText(/Antwort hier einfügen/), split = () => userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    await userEvent.type(field(), "Antworte immer auf Deutsch.");
    await split();
    expect(await screen.findByRole("status")).toHaveTextContent(/Anweisung für eine KI, keine Erinnerung/);
    expect(screen.getByRole("button", { name: "Lukas im Chat geben" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /übernehmen/ })).not.toBeInTheDocument();
    // Another text begins anew. Whole conversations belong into the prompt above, not into the chat.
    await userEvent.type(field(), " Und kurz.");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    kind = "gespraech";
    await split();
    expect(await screen.findByRole("status")).toHaveTextContent(/ganze Gespräche/);
    expect(screen.queryByRole("button", { name: "Lukas im Chat geben" })).not.toBeInTheDocument();
    expect(calls.every(call => call.pfad === "/lukas/erinnerungen/vorschau")).toBe(true);
  });

  it("Copies the prompt and says if it does not work", async () => {
    serverMock(() => undefined);
    const write = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("verboten"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    render(<MemoryImport />);
    await userEvent.click(screen.getByText("Perplexity"));
    fireEvent.click(screen.getByRole("button", { name: /Kopieren/ }));
    await screen.findByText("Kopiert");
    expect(write.mock.calls[0][0]).toMatch(/Nichts erfinden/);
    fireEvent.click(screen.getByRole("button", { name: /Kopiert/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Kopieren ging nicht");
  });

  it("reads a Lukas export, but the profile only on request", async () => {
    const callsValue = serverMock((r) => {
      if (r.pfad === "/lukas/sicherung/import/vorschau") return { body: { uebersicht: { lukas_memories: 12, lukas_goals: 3 }, erstelltAm: "2026-12-01T10:00:00Z" } };
      if (r.pfad === "/lukas/sicherung/import") return { body: { eingelesen: { erinnerungen: 12, ziele: 3 } } };
      return undefined;
    });
    const done = vi.fn();
    const { container } = render(<MemoryImport onFertig={done} />);
    await userEvent.click(screen.getByText("Lukas-Export"));
    const field = container.querySelector('input[type="file"]') as HTMLInputElement;
    const data = { format: "lukas-export", tabellen: {} };
    fireEvent.change(field, { target: { files: [new File([JSON.stringify(data)], "lukas-export.json", { type: "application/json" })] } });

    await screen.findByText(/Was soll übernommen werden/);
    expect(screen.getByRole("checkbox", { name: /Profil/ })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Erinnerungen/ })).toBeChecked();
    expect(screen.getByText("12")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: /Tagebuch/ }));
    await userEvent.click(screen.getByRole("button", { name: /Übernehmen/ }));

    await screen.findByText(/Übernommen: 12 erinnerungen, 3 ziele/);
    const post = callsValue.find((r) => r.pfad === "/lukas/sicherung/import")!;
    expect(post.body).toEqual({ daten: data, auswahl: { erinnerungen: true, ziele: true, tagebuch: false, skills: true, firmenwissen: true, profil: false } });
    expect(done).toHaveBeenCalledWith(15);
  });

  it("Reports an export file that is not JSON", async () => {
    serverMock(() => undefined);
    const { container } = render(<MemoryImport />);
    await userEvent.click(screen.getByText("Lukas-Export"));
    const field = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(field, { target: { files: [new File(["{kaputt"], "x.json")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("kein gültiges JSON");
  });

  it("Ask them about the other ones and ask them about the ones they have already taken.", async () => {
    serverMock((r) => {
      if (r.pfad === "/lukas/erinnerungen/vorschau") return { body: { vorschlaege: proposals.slice(0, 1) } };
      if (r.pfad === "/lukas/erinnerungen/import") return { body: { gespeichert: 1 } };
      return undefined;
    });
    const completion = vi.fn();
    render(<MemoryImport onAbschluss={completion} />);
    await userEvent.click(screen.getByText("ChatGPT"));
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "- Heißt Anna");
    await userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    await userEvent.click(await screen.findByRole("button", { name: /1 übernehmen/ }));
    expect(await screen.findByText(/Erinnerungen von einer anderen KI übernehmen/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Ja, weitere KI/ }));
    const chatgpt = screen.getByRole("button", { name: /ChatGPT: bereits übernommen/ });
    expect(chatgpt).toBeDisabled();
    expect(screen.getByRole("button", { name: "Claude" })).toBeEnabled();

    await userEvent.click(screen.getByText("Claude"));
    await userEvent.type(screen.getByLabelText(/Antwort hier einfügen/), "- x");
    await userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    await userEvent.click(await screen.findByRole("button", { name: /1 übernehmen/ }));
    await userEvent.click(await screen.findByRole("button", { name: /Nein, weiter/ }));
    expect(completion).toHaveBeenCalled();
  });

  it("Reads long texts in parts, shows the progress and removes double", async () => {
    let on: (() => void) | null = null;
    const callsValue = serverMock(async (r) => {
      if (r.pfad !== "/lukas/erinnerungen/vorschau") return undefined;
      const part = String((r.body as { text: string }).text);
      if (part.startsWith("- B")) await new Promise<void>((ok) => { on = ok; });
      return { body: { vorschlaege: [{ inhalt: part.slice(0, 3), kategorie: "personal", wichtigkeit: 5 }, { inhalt: "Heißt Anna", kategorie: "personal", wichtigkeit: 8 }] } };
    });
    render(<MemoryImport />);
    await userEvent.click(screen.getByText("Gemini"));
    const lang = ["- A" + "a".repeat(4990), "- B" + "b".repeat(4990)].join("\n");
    fireEvent.change(screen.getByLabelText(/Antwort hier einfügen/), { target: { value: lang } });
    await userEvent.click(screen.getByRole("button", { name: /In Erinnerungen aufteilen/ }));
    expect(await screen.findByText(/Lese Teil 2 von 2/)).toBeInTheDocument();
    expect(screen.getByText(/2 Erinnerungen gefunden/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "75");
    await waitFor(() => expect(on).not.toBeNull());
    on!();
    await screen.findByText("3 von 3 ausgewählt");
    expect(callsValue.filter((r) => r.pfad === "/lukas/erinnerungen/vorschau")).toHaveLength(2);
  });

  it("Share text on line boundaries", () => {
    expect(partsText("a\nb\nc", 3)).toEqual(["a\nb", "c"]);
    expect(partsText("kurz")).toEqual(["kurz"]);
    expect(partsText("x".repeat(7), 3)).toEqual(["xxx", "xxx", "x"]);
  });
});
