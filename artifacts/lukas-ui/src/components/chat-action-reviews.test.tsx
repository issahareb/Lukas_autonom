// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ChatActionReviews } from "./chat-action-reviews";

afterEach(() => { vi.unstubAllGlobals(); });

it("defers locally and only confirms a reviewed action from this chat", async () => {
  const row = { id: 12, conversation: 2, tool: "browser_do", revision: "v1", createdAt: "2026-03-04T10:00:00Z", smsId: null };
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      writes.push([url, JSON.parse(String(init.body))]);
      return Response.json({ id: 12, conversation: 2, outcome: "done" });
    }
    return Response.json(writes.length ? [] : [row, { ...row, id: 13, conversation: 3 }]);
  });
  render(<ChatActionReviews conversation={2} busy={false} />);
  const click = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
  await click("Noch unklar");
  expect(screen.queryByText(/Aktion #13/)).toBeNull();
  await click("Offenen Vorgang prüfen");
  await click("Sicher nicht erfolgt");
  await click("Abbrechen");
  await click("Bereits erfolgt");
  expect(writes).toHaveLength(0);
  await click("Als erfolgt bestätigen");
  expect(await screen.findByRole("status")).toHaveTextContent("Aktion #12 geklärt. Nichts wurde wiederholt.");
  expect(writes).toEqual([[expect.stringMatching(/\/lukas\/aktionen\/chat\/2\/12$/),
    { tool: "browser_do", revision: "v1", outcome: "done" }]]);
});
