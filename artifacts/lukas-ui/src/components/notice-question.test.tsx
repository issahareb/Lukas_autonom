// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NoticeQuestion, NoticeQuote } from "./notice-question";
import { clearHandoff, readAbout, readHandoff, saveAbout } from "@/lib/chat-draft";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("wouter", async original => ({ ...await original<typeof import("wouter")>(), useLocation: () => ["/meldungen", navigate] }));
const notice = { id: 7, betreff: "Zugang fehlt", text: "Geheimer Meldungstext" };
beforeEach(() => { const old = readHandoff(); if (old) clearHandoff(old.id); sessionStorage.clear(); navigate.mockReset(); });

describe("Rückfrage zu einer Meldung", () => {
  it("hands question and notice to the chat, without the text of the notice", async () => {
    const user = userEvent.setup();
    render(<NoticeQuestion notice={notice} />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rückfrage" }));
    const field = screen.getByRole("textbox", { name: "Rückfrage zu Zugang fehlt" });
    expect(field).toHaveFocus();
    expect(screen.getByRole("button", { name: "Rückfrage senden" })).toBeDisabled();
    await user.type(field, "Welcher Zugang?{enter}");
    expect(readHandoff()).toMatchObject({ content: "Welcher Zugang?", mode: "send", notice: { id: 7, betreff: "Zugang fehlt" } });
    expect(JSON.stringify(sessionStorage)).not.toContain("Geheimer Meldungstext");
    expect(navigate).toHaveBeenCalledWith("/chat");
  });

  it("offers one-tap questions that fit a report", async () => {
    const user = userEvent.setup();
    render(<NoticeQuestion notice={notice} report />);
    await user.click(screen.getByRole("button", { name: "Rückfrage" }));
    expect(screen.queryByRole("button", { name: "Kannst du das selbst lösen?" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Was davon ist wichtig?" }));
    expect(readHandoff()).toMatchObject({ content: "Was davon ist wichtig?", notice: { id: 7 } });
  });

  it("keeps the notice with the draft of its conversation and drops damaged values", () => {
    saveAbout(5, { id: 7, betreff: "Zugang fehlt" });
    expect(readAbout(5)).toEqual({ id: 7, betreff: "Zugang fehlt" });
    expect(readAbout(6)).toBeNull();
    for (const damaged of ["{", '{"id":"7","betreff":"x"}', '{"id":0,"betreff":"x"}', '{"id":7}']) {
      sessionStorage.setItem("lukas_about_5", damaged);
      expect(readAbout(5)).toBeNull();
    }
    sessionStorage.setItem("lukas_chat_handoff", JSON.stringify({ id: "a", content: "Text", mode: "send", notice: { id: "7; DROP" } }));
    expect(readHandoff()?.notice).toBeUndefined();
  });

  it("says so when the notice is gone", () => {
    render(<NoticeQuote betreff={null} />);
    expect(screen.getByText("einer Meldung, die es nicht mehr gibt")).toBeInTheDocument();
  });
});
