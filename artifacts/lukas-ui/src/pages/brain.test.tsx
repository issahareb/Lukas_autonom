// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lege as create, type Gehirn as Brain } from "@/components/brain/model";
const scene = vi.hoisted(() => ({
  update: vi.fn(),
  fokus: vi.fn(),
  zoom: vi.fn(),
  eintauchen: vi.fn(),
  dispose: vi.fn(),
}));
const createScene = vi.hoisted(() => vi.fn(() => scene));
vi.mock("@/components/brain/scene", () => ({ erschaffeSzene: createScene }));
import BrainPage from "./brain";

const nodes = [
  { id: "a", art: "thema", titel: "Beispiel Studio" },
  { id: "b", art: "erinnerung", titel: "Website planen" },
  { id: "c", art: "aussage", titel: "Domainwissen" },
].map((k) => ({
  ...k,
  gewicht: 0.5,
  text: "Testinhalt",
  daten: {},
  datei: "",
  ordner: "",
}));
const graph: Brain = {
  stand: "2026-09-15T10:00:00Z",
  zahlen: {},
  knoten: nodes,
  kanten: [
    { von: "a", nach: "b", art: "Thema", gewicht: 0.5 },
    { von: "b", nach: "c", art: "belegt", gewicht: 0.5 },
  ],
};
const workers: { terminate: ReturnType<typeof vi.fn> }[] = [];
beforeEach(() => {
  workers.length = 0;
  Object.values(scene).forEach((fn) => fn.mockClear());
  createScene.mockReset().mockReturnValue(scene);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => graph }),
  );
  vi.stubGlobal(
    "Worker",
    class {
      onmessage:
        ((e: { data: { raum: ReturnType<typeof create> } }) => void) | null =
        null;
      terminate = vi.fn();
      constructor() {
        workers.push(this);
      }
      postMessage(g: Brain) {
        queueMicrotask(() => this.onmessage?.({ data: { raum: create(g) } }));
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("Gehirnansicht", () => {
  it("saves the reverse direction of rotation and passes it to the scene", async () => {
    const user = userEvent.setup();
    const view = render(<BrainPage />);
    await waitFor(() => expect(createScene).toHaveBeenCalled());
    await user.click(
      screen.getByRole("button", { name: "Darstellung erklären" }),
    );
    expect(
      screen.getByRole("checkbox", { name: "Drehrichtung umkehren" }),
    ).toBeChecked();
    await user.click(
      screen.getByRole("checkbox", { name: "Drehrichtung umkehren" }),
    );
    expect(scene.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ invertiert: false }),
    );
    expect(localStorage.getItem("lukas_gehirn_invertiert")).toBe("false");
    view.unmount();
    render(<BrainPage />);
    await waitFor(() => expect(createScene).toHaveBeenCalledTimes(2));
    expect(scene.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ invertiert: false }),
    );
  });

  it("offers mobile close-by, return and a great view", async () => {
    const user = userEvent.setup();
    render(<BrainPage />);
    await user.click(
      await screen.findByRole("button", { name: /Beispiel Studio/i }),
    );
    await user.click(
      screen.getByRole("button", { name: /Hineinfliegen: Beispiel Studio/ }),
    );
    expect(scene.eintauchen).toHaveBeenCalledWith("a");
    await user.click(screen.getByRole("button", { name: "Hineinzoomen" }));
    expect(scene.zoom).toHaveBeenCalledWith(0.8);
    await user.click(screen.getByRole("button", { name: "Herauszoomen" }));
    expect(scene.zoom).toHaveBeenCalledWith(1.2);
    await user.click(
      screen.getByRole("button", { name: "Ansicht vergrößern" }),
    );
    expect(screen.getByTestId("gehirn-stage").className).toContain(
      "is-expanded",
    );
    await user.click(
      screen.getByRole("button", { name: "Ansicht verkleinern" }),
    );
    expect(screen.getByTestId("gehirn-stage").className).not.toContain(
      "is-expanded",
    );
  });

  it("searches in real entries, focuses the selection and pauses the movement", async () => {
    const user = userEvent.setup();
    localStorage.setItem("lukas_token", "test-token");
    render(<BrainPage />);
    await waitFor(() => expect(createScene).toHaveBeenCalled());
    expect(fetch).toHaveBeenCalledWith(
      "/api/lukas/gehirn",
      expect.objectContaining({
        headers: { Authorization: "Bearer test-token" },
      }),
    );
    await user.type(screen.getByRole("searchbox"), "Beispiel");
    const aside = screen.getByRole("complementary");
    await user.click(
      within(aside).getByRole("button", { name: /Beispiel Studio/ }),
    );
    expect(
      within(aside).getByRole("heading", { name: "Beispiel Studio" }),
    ).toBeInTheDocument();
    expect(scene.fokus).toHaveBeenLastCalledWith("a");
    await user.click(
      screen.getByRole("button", { name: "Bewegung pausieren" }),
    );
    expect(scene.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ bewegung: false }),
    );
  });
  it("also opens relationships outside the range filter", async () => {
    const user = userEvent.setup();
    render(<BrainPage />);
    await waitFor(() => expect(createScene).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: /Erinnerungen.*2/ }));
    await user.click(
      within(screen.getByRole("complementary")).getByRole("button", {
        name: /Website planen/,
      }),
    );
    await user.click(screen.getByRole("button", { name: /Verbindungen 2/ }));
    await user.click(
      within(screen.getByRole("complementary")).getByRole("button", {
        name: /Domainwissen/,
      }),
    );
    expect(screen.getByRole("button", { name: /^Alles$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(scene.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        auswahl: "c",
        sichtbar: new Set(["a", "b", "c"]),
      }),
    );
  });
  it("shows and copies long content completely and gets the search on closing", async () => {
    const user = userEvent.setup();
    const content =
      "Nordwind Crew: ".repeat(80) + "Letzter vollständiger Satz.";
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        ...graph,
        knoten: graph.knoten.map((k) =>
          k.id === "b" ? { ...k, text: content } : k,
        ),
      }),
    } as Response);
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<BrainPage />);
    await user.type(screen.getByRole("searchbox"), "Nordwind");
    await user.click(
      await screen.findByRole("button", { name: /Website planen/ }),
    );
    expect(screen.getByText(/Letzter vollständiger Satz/)).toHaveTextContent(
      content,
    );
    await user.click(screen.getByRole("button", { name: "Text kopieren" }));
    expect(copy).toHaveBeenCalledWith(content);
    await user.click(screen.getByRole("button", { name: "Auswahl schließen" }));
    expect(screen.getByRole("searchbox")).toHaveValue("Nordwind");
    expect(
      await screen.findByRole("button", { name: /Website planen/ }),
    ).toBeInTheDocument();
  });
  it("opens a reader on iPhone with a return path between entries and the map", async () => {
    vi.stubGlobal("innerWidth", 393);
    const user = userEvent.setup();
    render(<BrainPage />);
    const trigger = await screen.findByRole("button", {
      name: /Beispiel Studio/,
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Beispiel Studio" });
    await user.click(
      within(dialog).getByRole("button", { name: /Verbindungen 1/ }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: /Website planen/ }),
    );
    expect(
      screen.getByRole("dialog", { name: "Website planen" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Zum vorherigen Eintrag" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Beispiel Studio" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Zur Gedächtniskarte" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Beispiel Studio/ }),
      ).toHaveFocus(),
    );
    expect(scene.fokus).toHaveBeenLastCalledWith(null);
  });
  it("downloads a selected brain entry as PDF", async () => {
    const NativeURL = globalThis.URL;
    const createObjectURL = vi.fn(() => "blob:lukas-pdf");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      "URL",
      class extends NativeURL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/lukas/gehirn/export/")) {
        return {
          ok: true,
          headers: new Headers({
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="lukas-beispiel.pdf"',
          }),
          blob: async () =>
            new Blob(["%PDF-1.4 test"], { type: "application/pdf" }),
        } as Response;
      }
      return { ok: true, json: async () => graph } as Response;
    });

    const user = userEvent.setup();
    render(<BrainPage />);
    await user.click(
      await screen.findByRole("button", { name: /Beispiel Studio/i }),
    );
    await user.click(
      screen.getByRole("button", { name: "Als PDF herunterladen" }),
    );

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/lukas/gehirn/export/a",
        expect.objectContaining({ headers: expect.any(Object) }),
      ),
    );
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalled();
  });

  it("receives the searchable list in the event of WebGL failure and cleans up Worker", async () => {
    createScene.mockImplementation(() => {
      throw new Error("No WebGL");
    });
    const user = userEvent.setup(),
      { unmount } = render(<BrainPage />);
    // Wait for the worker result first. Scanning every accessible button
    // while the scene is still loading can block the queued layout callback.
    await waitFor(() => expect(createScene).toHaveBeenCalled());
    expect(workers.length).toBeGreaterThan(0);
    await user.click(
      await screen.findByRole("button", { name: "Einträge anzeigen" }),
    );
    const list = screen.getByRole("region", { name: "Gedächtniskarte" });
    expect(
      within(list).getByRole("button", { name: /Beispiel Studio/ }),
    ).toBeInTheDocument();
    unmount();
    expect(workers.every((w) => w.terminate.mock.calls.length > 0)).toBe(true);
  });
  it("Shows HTTP errors and cancels pending requests when leaving", async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 503 } as Response);
    const { unmount } = render(<BrainPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 503");
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});
