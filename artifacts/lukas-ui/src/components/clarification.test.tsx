// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { ClarificationCard, clarificationFromSteps, repliedAnswers, type Clarification } from "./clarification";

const question: Clarification = { surface: "lukas-rueckfrage", id: "q", conversationId: 9, fragen: [{ frage: "Welcher Termin?", optionen: ["Montag", { text: "Dienstag", erklaerung: "Vormittags frei" }], empfohlen: 2 }] };
const several: Clarification = { ...question, id: "s", fragen: [{ frage: "Für wen?", optionen: ["Anna", "Ben", "Cem"], mehrfach: true }, { frage: "Wie lang?" }] };
const heading = "Antwort auf deine Rückfrage:\n";
beforeEach(() => sessionStorage.clear());
const show = (frage: Clarification, send: (text: string) => Promise<boolean>) => render(<ClarificationCard frage={frage} busy={false} antworten={send} />);

it("sends a tapped answer at once and marks the recommendation", async () => {
  const user = userEvent.setup(), send = vi.fn(async (_: string) => true); show(question, send);
  expect(screen.getByRole("radio", { name: /Dienstag.*Vormittags frei.*Empfohlen/ })).toBeInTheDocument();
  await user.click(screen.getByRole("radio", { name: /Montag/ }));
  expect(send.mock.calls).toEqual([[heading + "1. Antwort: Montag"]]);
});
it("keeps an own answer after a failed transfer and after a reload", async () => {
  const user = userEvent.setup(), send = vi.fn(async (_: string) => false); const { unmount } = show(question, send);
  await user.type(screen.getByRole("textbox"), "Mittwoch{enter}");
  await screen.findByRole("alert"); expect(screen.getByRole("textbox")).toHaveValue("Mittwoch");
  expect(send.mock.calls).toEqual([[heading + "1. Antwort: Mittwoch"]]);
  unmount(); show(question, send); expect(screen.getByRole("textbox")).toHaveValue("Mittwoch");
});
it("walks through several questions, combines answers and can go back", async () => {
  const user = userEvent.setup(), send = vi.fn(async (_: string) => true); show(several, send);
  await user.click(screen.getByRole("checkbox", { name: /Anna/ })); await user.click(screen.getByRole("checkbox", { name: /Cem/ }));
  expect(send).not.toHaveBeenCalled(); expect(screen.getByText("1 von 2")).toBeInTheDocument();
  await user.type(screen.getByRole("textbox"), "Dora"); await user.click(screen.getByRole("button", { name: "Nächste Frage" }));
  expect(screen.getByRole("heading")).toHaveTextContent("Wie lang?"); expect(screen.queryByRole("checkbox")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Zurück" })); expect(screen.getByRole("checkbox", { name: /Anna/ })).toBeChecked();
  await user.click(screen.getByRole("button", { name: "Nächste Frage" })); await user.type(screen.getByRole("textbox"), "Eine Seite{enter}");
  expect(send.mock.calls).toEqual([[heading + "1. Antwort: Anna, Cem, Dora\n2. Antwort: Eine Seite"]]);
});
it("leaves the decision to Lukas, in English too", async () => {
  const user = userEvent.setup(), send = vi.fn(async (_: string) => true);
  render(<LanguageProvider start="en"><ClarificationCard frage={question} busy={false} antworten={send} /></LanguageProvider>);
  await user.click(screen.getByRole("button", { name: "Lukas decides" }));
  await waitFor(() => expect(send).toHaveBeenCalledWith("Answer to your follow-up question\n1. You decide."));
});
it("shows only the answers of a reply", () => {
  expect(repliedAnswers(heading + "1. Antwort: Anna\nund Ben\n2. Antwort: Kurz")).toEqual(["Anna\nund Ben", "Kurz"]);
  expect(repliedAnswers("Answer to your follow-up question\n1. Wednesday")).toEqual(["Wednesday"]);
  expect(repliedAnswers("1. Milch\n2. Brot")).toBeNull();
});
it("accepts only successful structured questions of the active conversation", () => {
  const step = { tool: "frage_betreiber", input: "{}", ok: true, result: JSON.stringify(question), ms: 1 };
  expect(clarificationFromSteps([step], 9)?.id).toBe("q"); expect(clarificationFromSteps([step], 10)).toBeNull();
  expect(clarificationFromSteps([{ ...step, ok: false }], 9)).toBeNull();
  expect(clarificationFromSteps([{ ...step, tool: "fetch_url" }], 9)).toBeNull();
  expect(clarificationFromSteps([{ ...step, result: "Was möchtest du?" }], 9)).toBeNull();
  expect(clarificationFromSteps([{ ...step, result: JSON.stringify({ ...question, fragen: [{ frage: "x?", optionen: [{ text: 5 }, null] }] }) }], 9)).toBeNull();
});
