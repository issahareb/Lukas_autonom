// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The front page. It's the first thing you see about Luke, and it has few moving parts — but each of
 * them says something, so it's not whether it's pretty (it can't be a test), but whether the
 * statements are true: 1. The character shows the state in which Luke is REALLY. A character who
 * "listens" while the mic is off is worse than no display at all. 2 The button on the right changes
 * with what you do. If the wrong one is there, a click does not send the question — or opens the
 * microphone without asking. 3 The question is not lost. It is passed to the chat; if it does not
 * arrive there, it has been typed for free.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigiert: string[] = [];
vi.mock("wouter", () => ({
  useLocation: () => ["/", (ziel: string) => navigiert.push(ziel)],
}));

// The voice channel is provided: a real WebRTC connection has lost nothing in a test, and here is
// checked what the site does DARAUS.
const sprachStand = {
  status: "aus" as string,
  fehler: null as string | null,
  zeilen: [] as { role: "user" | "assistant"; text: string }[],
  mikro: null,
  ausgabe: null,
  aktiv: false,
  starten: vi.fn(),
  beenden: vi.fn(),
};
vi.mock("@/hooks/use-voice-session", () => ({
  useSprachsitzung: () => sprachStand,
}));
vi.mock("@/hooks/use-audio-level", () => ({
  useAudioPegel: () => ({ current: 0 }),
}));

// The tiles show real values, and they're fixed here so the test checks that they ARE AWARD — not
// what the server is delivering randomly.
const dashboardStand = {
  data: {
    status: {
      mood: "wach",
      energy: "hoch",
      obsession: "Die Migrationskette",
      note: "",
      activeGoalsCount: 3,
      memoriesCount: 128,
      lastActive: new Date().toISOString(),
    },
    recentDiary: [{ id: 1, content: "Heute lief der Umstieg.", createdAt: new Date().toISOString() }],
    recentMemories: [{ id: 1, content: "Anna mag kurze Antworten.", createdAt: new Date().toISOString() }],
    activeGoals: [],
    mediaJobs: [],
    recentEmotions: [],
    character: null,
  } as unknown,
};
vi.mock("@workspace/api-client-react", () => ({
  useGetLukasDashboard: () => dashboardStand,
}));
// The block "Wait for you" gets its own data; it has nothing to check here and is therefore
// decommissioned.
vi.mock("@/components/pending-actions", () => ({ WartetAufDich: () => null }));

import Dashboard from "./dashboard";
import { readHandoff } from "@/lib/chat-draft";

beforeEach(() => {
  navigiert.length = 0;
  sessionStorage.clear();
  Object.assign(sprachStand, {
    status: "aus",
    fehler: null,
    zeilen: [],
    aktiv: false,
    starten: vi.fn(),
    beenden: vi.fn(),
  });
});

describe("Startseite", () => {
  it("Shows the character in peace as long as nothing is going", () => {
    render(<Dashboard />);
    expect(document.querySelector('.home-character [data-mood="idle"]')).toBeTruthy();
    expect(screen.getByLabelText("Lukas wartet")).toBeTruthy();
  });

  it("shows 'listen' and 'speak' exactly when it is so", () => {
    sprachStand.status = "hoert";
    sprachStand.aktiv = true;
    const { rerender } = render(<Dashboard />);
    expect(document.querySelector('.home-character [data-mood="listening"]')).toBeTruthy();

    sprachStand.status = "spricht";
    rerender(<Dashboard />);
    expect(document.querySelector('.home-character [data-mood="speaking"]')).toBeTruthy();
  });

  it("offer the voice as long as nothing is typed", () => {
    render(<Dashboard />);
    expect(screen.getByLabelText("Mit Lukas sprechen")).toBeTruthy();
    expect(screen.queryByLabelText("Senden")).toBeNull();
  });

  it("Changes to Send as soon as something is in the field", async () => {
    const nutzer = userEvent.setup();
    render(<Dashboard />);
    await nutzer.type(screen.getByLabelText("Frage an Lukas"), "Was ist heute wichtig?");

    expect(screen.getByLabelText("Senden")).toBeTruthy();
    // Otherwise, a click on the same spot opened the microphone unasked.
    expect(screen.queryByLabelText("Mit Lukas sprechen")).toBeNull();
  });

  it("passes the question to the chat and emptys the field", async () => {
    const nutzer = userEvent.setup();
    render(<Dashboard />);
    const feld = screen.getByLabelText("Frage an Lukas") as HTMLTextAreaElement;
    await nutzer.type(feld, "Wie steht es um die Ziele?");
    await nutzer.click(screen.getByLabelText("Senden"));

    await waitFor(() => {
      expect(readHandoff()?.content).toBe("Wie steht es um die Ziele?");
      expect(readHandoff()?.mode).toBe("send");
    });
    expect(navigiert).toContain("/chat");
    expect(feld.value).toBe("");
  });

  it("Do not send an empty question", async () => {
    const nutzer = userEvent.setup();
    render(<Dashboard />);
    // Only spaces: the key remains the voice, there is nothing to send.
    await nutzer.type(screen.getByLabelText("Frage an Lukas"), "   ");
    expect(screen.queryByLabelText("Senden")).toBeNull();
    expect(sessionStorage.getItem("lukas_startfrage")).toBeNull();
    expect(navigiert).toHaveLength(0);
  });

  it("starts the conversation on click and ends it on the same place", async () => {
    const nutzer = userEvent.setup();
    const { rerender } = render(<Dashboard />);
    await nutzer.click(screen.getByLabelText("Mit Lukas sprechen"));
    expect(sprachStand.starten).toHaveBeenCalled();

    sprachStand.status = "hoert";
    sprachStand.aktiv = true;
    rerender(<Dashboard />);
    await nutzer.click(screen.getByLabelText("Gespräch beenden"));
    expect(sprachStand.beenden).toHaveBeenCalled();
  });

  it("indicates a voice connection error instead of remaining silent", () => {
    sprachStand.status = "fehler";
    sprachStand.fehler = "Mikrofon nicht erlaubt";
    render(<Dashboard />);
    expect(screen.getByText("Mikrofon nicht erlaubt")).toBeTruthy();
  });

  it("Shows in the tiles what Lukas really has right now", () => {
    render(<Dashboard />);
    // Without these values, the page would be pretty and empty – that was the reason to bring back
    // the old overview.
    expect(screen.getByText("wach")).toBeTruthy();
    expect(screen.getByText("Die Migrationskette")).toBeTruthy();
    expect(screen.getByText("128 Erinnerungen")).toBeTruthy();
    expect(screen.getByText("3 aktive Ziele")).toBeTruthy();
  });

  it("leads from a tile to where more of it stands", async () => {
    const nutzer = userEvent.setup();
    render(<Dashboard />);
    await nutzer.click(screen.getByText("128 Erinnerungen"));
    expect(navigiert).toContain("/memory");
  });
});
