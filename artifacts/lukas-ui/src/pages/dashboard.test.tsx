// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The front page. It's the first thing you see about Lukas, and it has few moving parts — but each of
 * them says something, so it's not whether it's pretty (it can't be a test), but whether the
 * statements are true: 1. The character shows the state in which Lukas is REALLY. A character who
 * "listens" while the mic is off is worse than no display at all. 2 The button on the right changes
 * with what you do. If the wrong one is there, a click does not send the question — or opens the
 * microphone without asking. 3 The question is not lost. It is passed to the chat; if it does not
 * arrive there, it has been typed for free.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigated: string[] = [];
let leave: (() => void) | null = null;
vi.mock("wouter", () => ({
  useLocation: () => ["/", (goal: string) => { navigated.push(goal); leave?.(); }],
}));

// The voice channel is provided: a real WebRTC connection has lost nothing in a test, and here is
// checked what the site does DARAUS.
const voiceStand = {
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
  useVoiceSession: () => voiceStand,
}));
vi.mock("@/hooks/use-audio-level", () => ({
  useAudioLevel: () => ({ current: 0 }),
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
vi.mock("@/components/pending-actions", () => ({ NeedsAttention: () => null }));

const budgetStand = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("@/components/work-budget", async (original) => ({
  ...await original<typeof import("@/components/work-budget")>(),
  useWorkBudget: () => budgetStand,
}));

import Dashboard from "./dashboard";
import { clearHandoff, queueChat, readHandoff, readHomeDraft, takeFiles } from "@/lib/chat-draft";
import { LanguageProvider } from "@/lib/i18n";

beforeEach(() => {
  navigated.length = 0; leave = null;
  const pending = readHandoff();
  if (pending) clearHandoff(pending.id);
  sessionStorage.clear();
  budgetStand.data = null;
  Object.assign(voiceStand, {
    status: "aus",
    fehler: null,
    zeilen: [],
    aktiv: false,
    starten: vi.fn(),
    beenden: vi.fn(),
  });
});

describe("Private day shortcut", () => {
  for (const [language, name, prefix] of [
    ["de", "Meinen Tag anzeigen", "/heute"],
    ["en", "Show my day", "/today"],
  ] as const) {
    it(`uses the device time zone in ${language} without activating the mic`, async () => {
      const user = userEvent.setup();
      render(<LanguageProvider start={language}><Dashboard /></LanguageProvider>);
      await user.click(screen.getByRole("button", { name }));
      expect(navigated).toEqual(["/chat"]);
      expect(readHandoff()).toMatchObject({
        content: `${prefix} ${Intl.DateTimeFormat().resolvedOptions().timeZone}`, mode: "send",
      });
      expect(voiceStand.starten).not.toHaveBeenCalled();
    });
  }

  it("does not interrupt a written draft, a call or a pending connection", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Dashboard />);
    const shortcut = () => screen.queryByRole("button", { name: "Meinen Tag anzeigen" });
    expect(shortcut()).toBeTruthy();
    await user.type(screen.getByRole("textbox"), "keep this");
    expect(shortcut()).toBeNull();
    await user.clear(screen.getByRole("textbox"));
    expect(shortcut()).toBeTruthy();
    voiceStand.status = "verbindet";
    rerender(<Dashboard />);
    expect(shortcut()).toBeNull();
    Object.assign(voiceStand, { aktiv: true, status: "hoert" });
    rerender(<Dashboard />);
    expect(shortcut()).toBeNull();
    expect(readHandoff()).toBeNull();
  });

  it("does not replace or send an older handoff", async () => {
    const user = userEvent.setup();
    const pending = queueChat("do not send", "draft");
    render(<Dashboard />);
    await user.click(screen.getByRole("button", { name: "Meinen Tag anzeigen" }));
    expect(navigated).toEqual([]);
    expect(readHandoff()).toEqual(pending);
    expect(screen.getByRole("alert").textContent).toContain("Chat");
  });
});

describe("First screen", () => {
  it("puts a prompt into the field without sending it", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);
    await user.click(await screen.findByRole("button", { name: "Was ist heute wichtig?" }));
    expect(screen.getByRole("textbox")).toHaveValue("Was ist heute wichtig?");
    expect(navigated).toEqual([]);
    expect(readHandoff()).toBeNull();
    // The prompts step back while something is written.
    expect(screen.queryByRole("button", { name: "Was ist heute wichtig?" })).toBeNull();
  });

  it.each([["Datei anhängen (im Chat)", "draft"], ["Senden", "send"]])("hands the text over once with „%s“, even when the page is gone at once", async (button, mode) => {
    const user = userEvent.setup();
    leave = render(<Dashboard />).unmount;
    await user.type(screen.getByRole("textbox"), "Ein Gedanke");
    expect(readHomeDraft()).toBe("Ein Gedanke");
    const picture = new File(["bild"], "foto.jpg", { type: "image/jpeg" });
    if (mode === "draft") {
      // The button opens the file selection. Nothing leaves the page before a file is chosen.
      const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
      await user.click(screen.getByRole("button", { name: button }));
      expect(opened).toHaveBeenCalledOnce();
      expect(readHandoff()).toBeNull();
      await user.upload(screen.getByTestId("input-start-files"), picture);
    } else await user.click(screen.getByRole("button", { name: button }));
    expect(readHandoff()).toMatchObject({ content: "Ein Gedanke", mode });
    expect(readHomeDraft()).toBe("");
    expect(takeFiles()).toEqual(mode === "draft" ? [picture] : []);
  });

  it("keeps the inbox below until it is asked for", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);
    const overview = screen.getByRole("region", { name: "Überblick" });
    expect(overview).not.toHaveAttribute("data-offen");
    expect(overview).toContainElement(screen.getByRole("heading", { name: "Posteingang" }));
    await user.click(screen.getByRole("button", { name: "Überblick" }));
    expect(overview).toHaveAttribute("data-offen");
    expect(overview).toHaveFocus();
  });

  it("opens the overview as soon as someone scrolls", () => {
    const { container } = render(<div className="app-scroll"><Dashboard /></div>);
    const scroller = container.querySelector(".app-scroll")!;
    scroller.scrollTop = 10; fireEvent.scroll(scroller);
    expect(screen.getByRole("region", { name: "Überblick" })).not.toHaveAttribute("data-offen");
    scroller.scrollTop = 60; fireEvent.scroll(scroller);
    expect(screen.getByRole("region", { name: "Überblick" })).toHaveAttribute("data-offen");
  });
});

describe("Budget cell", () => {
  const answer = { status: "available", separateAccount: false, monthlyUsd: 20, spentUsd: 6.4, limitedBy: null };
  const cell = () => screen.queryByRole("button", { name: /Autonome Arbeit/ });

  it("shows what was spent of the monthly amount and opens the settings", async () => {
    budgetStand.data = answer;
    render(<Dashboard />);
    expect(cell()?.textContent).toMatch(/6,40\s\$von 20\s\$ in diesem Monat/);
    await userEvent.setup().click(cell()!);
    expect(navigated).toEqual(["/einstellungen"]);
  });

  it("says that Lukas pauses when the amount is used up", () => {
    budgetStand.data = { ...answer, status: "exhausted", spentUsd: 20, limitedBy: "month" };
    const { rerender } = render(<Dashboard />);
    expect(cell()?.textContent).toContain("Für diesen Monat aufgebraucht, Lukas pausiert");
    budgetStand.data = { ...answer, status: "exhausted", limitedBy: "day" };
    rerender(<Dashboard />);
    expect(cell()?.textContent).toContain("Tageslimit erreicht, Lukas pausiert");
  });

  it("asks for an amount when none is set", () => {
    budgetStand.data = { ...answer, status: "missing", monthlyUsd: null, spentUsd: 0 };
    render(<Dashboard />);
    expect(cell()?.textContent).toContain("Budget festlegen");
  });

  it("keeps the page working without usable budget data", () => {
    for (const data of [{}, { ...answer, status: "unavailable" }, { ...answer, status: "local" }, { ...answer, separateAccount: true }]) {
      budgetStand.data = data;
      const { unmount } = render(<Dashboard />);
      expect(screen.getByRole("textbox")).toBeInTheDocument();
      expect(cell()).toBeNull();
      unmount();
    }
  });
});

describe("Startseite", () => {
  it("Shows the character in peace as long as nothing is going", () => {
    render(<Dashboard />);
    expect(document.querySelector('.home-character [data-mood="idle"]')).toBeTruthy();
    expect(screen.getByLabelText("Lukas wartet")).toBeTruthy();
    // The shell cannot confirm a successful inbox read on its own.
    expect(screen.queryByText(/Alles erledigt/)).toBeNull();
  });

  it("shows 'listen' and 'speak' exactly when it is so", () => {
    voiceStand.status = "hoert";
    voiceStand.aktiv = true;
    const { rerender } = render(<Dashboard />);
    expect(document.querySelector('.home-character [data-mood="listening"]')).toBeTruthy();

    voiceStand.status = "spricht";
    rerender(<Dashboard />);
    expect(document.querySelector('.home-character [data-mood="speaking"]')).toBeTruthy();
  });

  it("offer the voice as long as nothing is typed", () => {
    render(<Dashboard />);
    expect(screen.getByLabelText("Mit Lukas sprechen")).toBeTruthy();
    expect(screen.queryByLabelText("Senden")).toBeNull();
  });

  it("Changes to Send as soon as something is in the field", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);
    await user.type(screen.getByLabelText("Frage an Lukas"), "Was ist heute wichtig?");

    expect(screen.getByLabelText("Senden")).toBeTruthy();
    // Otherwise, a click on the same spot opened the microphone unasked.
    expect(screen.queryByLabelText("Mit Lukas sprechen")).toBeNull();
  });

  it("passes the question to the chat and emptys the field", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);
    const field = screen.getByLabelText("Frage an Lukas") as HTMLTextAreaElement;
    await user.type(field, "Wie steht es um die Ziele?");
    await user.click(screen.getByLabelText("Senden"));

    await waitFor(() => {
      expect(readHandoff()?.content).toBe("Wie steht es um die Ziele?");
      expect(readHandoff()?.mode).toBe("send");
    });
    expect(navigated).toContain("/chat");
    expect(field.value).toBe("");
  });

  it("Do not send an empty question", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);
    // Only spaces: the key remains the voice, there is nothing to send.
    await user.type(screen.getByLabelText("Frage an Lukas"), "   ");
    expect(screen.queryByLabelText("Senden")).toBeNull();
    expect(sessionStorage.getItem("lukas_startfrage")).toBeNull();
    expect(navigated).toHaveLength(0);
  });

  it("starts the conversation on click and ends it on the same place", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Dashboard />);
    await user.click(screen.getByLabelText("Mit Lukas sprechen"));
    expect(voiceStand.starten).toHaveBeenCalled();

    voiceStand.status = "hoert";
    voiceStand.aktiv = true;
    rerender(<Dashboard />);
    await user.click(screen.getByLabelText("Gespräch beenden"));
    expect(voiceStand.beenden).toHaveBeenCalled();
  });

  it("indicates a voice connection error instead of remaining silent", () => {
    voiceStand.status = "fehler";
    voiceStand.fehler = "Mikrofon nicht erlaubt";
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
    const user = userEvent.setup();
    render(<Dashboard />);
    await user.click(screen.getByText("128 Erinnerungen"));
    expect(navigated).toContain("/memory");
  });
});
