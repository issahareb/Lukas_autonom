// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

const navigated: string[] = [];
vi.mock("wouter", () => ({ useLocation: () => ["/", (goal: string) => navigated.push(goal)] }));

import { LanguageProvider, useT } from "@/lib/i18n";
import { lastChat, readDraft, readHandoff, saveDraft } from "@/lib/chat-draft";
import { describeHint, type Hint } from "@/hooks/use-prompt-suggestions";

const answer = (suggestions: unknown, pending = false) => Response.json({ suggestions, pending });
const hints: Hint[] = [
  { kind: "resume", subject: "Vergleiche drei Druckereien", conversationId: 7 },
  { kind: "pulls", subject: "me/shop", count: 2 },
  { kind: "connection", subject: "Kalender", purpose: "calendar" },
  { kind: "conversation", subject: "Wochenplanung", conversationId: 9 },
];
const rows = () => screen.getAllByRole("listitem").map(row => row.querySelector("strong")?.textContent);
/** The hook keeps the last answer, so every test loads it anew. */
async function show(props: { onFill?: (prompt: string) => void; hidden?: boolean } = {}, language: "de" | "en" = "de") {
  vi.resetModules();
  const { PromptSuggestions } = await import("./prompt-suggestions");
  const { LanguageProvider: Provider } = await import("@/lib/i18n");
  return render(<Provider start={language}><PromptSuggestions onFill={props.onFill ?? (() => {})} hidden={props.hidden}><button>Mein Tag</button></PromptSuggestions></Provider>);
}

beforeEach(() => { navigated.length = 0; });

it("fills the field and sends nothing", async () => {
  const user = userEvent.setup(), fill = vi.fn();
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(hints));
  await show({ onFill: fill });
  await user.click(await screen.findByRole("button", { name: "2 offene Pull Requests in me/shop" }));
  expect(fill).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("me/shop"));
  expect(navigated).toEqual([]);
  expect(readHandoff()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("reopens interrupted work with a draft, and never replaces one that is already there", async () => {
  const user = userEvent.setup();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(hints));
  await show();
  const resume = await screen.findByRole("button", { name: "Weitermachen: Vergleiche drei Druckereien" });
  saveDraft(7, "my own words");
  await user.click(resume);
  expect(readDraft(7)).toBe("my own words");
  saveDraft(7, "");
  await user.click(resume);
  expect(readDraft(7)).toBe("Setze den unterbrochenen Auftrag fort. Prüfe den aktuellen Stand.");
  expect(lastChat()).toBe(7);
  expect(navigated).toEqual(["/chat", "/chat"]);
  expect(readHandoff()).toBeNull();
});

it("shows three at a time and then the next ones", async () => {
  const user = userEvent.setup();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(hints));
  await show();
  await screen.findByText("Termine der Woche aus Kalender");
  expect(rows()).toHaveLength(3);
  await user.click(screen.getByRole("button", { name: "Andere Vorschläge" }));
  expect(rows()).toEqual(["Zurück zu: Wochenplanung", "Was ist heute wichtig?", "Lass uns meine Ziele sortieren."]);
});

it("offers general questions when there is nothing to go on or the server is silent", async () => {
  for (const reply of [answer([]), new Response("no", { status: 503 }), answer("broken"), answer([{ kind: "unknown", subject: "x" }, null, { kind: "goal" }])]) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reply);
    const view = await show({}, "en");
    await waitFor(() => expect(rows()).toEqual(["What matters today?", "Help me organize my goals.", "What can you take off my plate today?"]));
    expect(screen.queryByRole("button", { name: "Other suggestions" })).toBeNull();
    view.unmount();
  }
});

it("asks once more when GitHub was not ready", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer([], true)).mockResolvedValueOnce(answer([{ kind: "repository", subject: "me/site" }], true));
  await show();
  await screen.findByText("Was ist heute wichtig?");
  expect(fetcher).toHaveBeenCalledTimes(1);
  await screen.findByText("Neues in me/site", undefined, { timeout: 4_500 });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("names the newest pull request and what a goal is about", () => {
  const say = (text: string, values?: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_, key) => String(values?.[key]));
  expect(describeHint({ kind: "pulls", subject: "me/shop", count: 2, detail: "Neue Kasse" }, say as never)?.text).toBe("Der neueste: Neue Kasse");
  expect(describeHint({ kind: "goal", subject: "Website", detail: "Online vor dem Sommer" }, say as never)?.text).toBe("Online vor dem Sommer");
});

it("is out of reach while the operator is writing", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(hints));
  await show({ hidden: true });
  expect(screen.queryByRole("button")).toBeNull();
});

it("has a sentence for every kind in both languages", () => {
  const said: Record<string, string[]> = { de: [], en: [] };
  const all: Hint[] = [...hints, { kind: "pulls", subject: "a/b", count: 1 }, { kind: "repository", subject: "a/b" }, { kind: "goal", subject: "Ziel" }, { kind: "mail", subject: "" },
    { kind: "calls", subject: "", count: 1 }, { kind: "calls", subject: "", count: 3 }, ...(["mail", "tasks", "numbers", "files", "other"] as const).map(purpose => ({ kind: "connection" as const, subject: "X", purpose }))];
  function Say({ language }: { language: "de" | "en" }) {
    const t = useT();
    for (const hint of all) { const made = describeHint(hint, t); expect(made).not.toBeNull(); said[language].push(made!.label, made!.text, made!.action, made!.prompt); }
    return null;
  }
  for (const language of ["de", "en"] as const) render(<LanguageProvider start={language}><Say language={language} /></LanguageProvider>);
  expect(said.de.join()).not.toMatch(/\{\w+\}/); expect(said.en.join()).not.toMatch(/\{\w+\}|[äöüß]/i);
  said.en.forEach((text, i) => { if (text) expect(text).not.toBe(said.de[i]); });
});
