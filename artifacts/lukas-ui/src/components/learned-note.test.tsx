// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { ReplyCorrection } from "@workspace/api-client-react";
import { LearnedNote, learnedFrom } from "./learned-note";

const stored: ReplyCorrection = { id: 5, note: "Zu lang", mode: "recent", revision: 0, createdAt: "2026-12-29T00:00:00.000Z" };
function Host() { const [row, setRow] = useState(stored); return <LearnedNote row={row} onChange={setRow} />; }
afterEach(() => vi.unstubAllGlobals());

it("narrows a lesson, takes it back and brings it back with the current revision", async () => {
  let row = stored;
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    sent.push([url.replace(/.*\/api/, ""), init.method, body]);
    if (body.revision !== row.revision) return Response.json({ error: "changed" }, { status: 409 });
    row = { ...row, mode: body.mode, revision: row.revision + 1 };
    return Response.json(row);
  }));
  render(<Host />);
  expect(screen.getByRole("status")).toHaveTextContent("Für alle Antworten gemerkt");
  await userEvent.click(screen.getByRole("button", { name: "Nur bei diesem Thema" }));
  expect(await screen.findByText("Für dieses Thema gemerkt")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Nicht merken" }));
  expect(await screen.findByText("Nicht gemerkt")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Doch merken" }));
  expect(await screen.findByText("Für alle Antworten gemerkt")).toBeInTheDocument();
  expect(sent).toEqual(["topic", "paused", "recent"].map((mode, revision) => ["/lukas/reply-corrections/5", "PATCH", { mode, revision }]));
});

it("keeps showing the stored state when a change fails", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
  render(<Host />);
  await userEvent.click(screen.getByRole("button", { name: "Nicht merken" }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Für alle Antworten gemerkt");
});

it("ignores anything that is not a stored correction", () => {
  for (const value of [undefined, null, true, {}, { ...stored, id: "5" }, { ...stored, note: "" }, { ...stored, mode: "always" }]) expect(learnedFrom(value)).toBeNull();
  expect(learnedFrom(stored)).toBe(stored);
});
