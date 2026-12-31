// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GoogleSearch } from "./google-search";

let rights = { open: true, research: false };
const calls: { url: string; body?: string }[] = [];
const answer = { text: "Antwort von Google.", sources: [{ title: "Quelle", url: "https://quelle.example/1" }], suggestions: "<style>a{}</style><a href='https://google.com/x'>x</a>", searched: true };
beforeEach(() => {
  rights = { open: true, research: false }; calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), body: init.body as string | undefined });
    return Response.json(init.method === "POST" ? answer : rights);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const link = () => screen.findByRole("link", { name: /Google/ });

test("only the text in the field is in the link, and nothing goes out before the tap", async () => {
  const close = vi.fn();
  render(<GoogleSearch start={"  Preise &  Essen? "} onClose={close} />);
  const open = await link();
  expect(open.getAttribute("href")).toBe("https://www.google.com/search?q=Preise+%26+Essen%3F");
  expect(open.getAttribute("rel")).toBe("noopener noreferrer");
  expect(calls).toHaveLength(1);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Neu" } });
  expect((await link()).getAttribute("href")).toMatch(/q=Neu$/);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(calls).toHaveLength(1);
});

test("a password, an internal address or a local installation: no link", async () => {
  const view = render(<GoogleSearch start="Passwort: hund123" onClose={() => undefined} />);
  await screen.findByRole("alert");
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(screen.queryByRole("link")).toBeNull();
  view.unmount();
  rights = { open: false, research: false };
  render(<GoogleSearch start="Wetter" onClose={() => undefined} />);
  await screen.findByRole("alert");
  expect(screen.queryByRole("link")).toBeNull();
});

test("a research shows answer, sources and Google's suggestions, locked in a frame", async () => {
  rights = { open: true, research: true };
  const view = render(<GoogleSearch start="Preise" onClose={() => undefined} />);
  await link();
  fireEvent.click(screen.getAllByRole("button").find(button => /esearch|echerch/.test(button.textContent ?? ""))!);
  await screen.findByText("Antwort von Google.");
  expect(JSON.parse(calls[1].body!)).toMatchObject({ frage: "Preise" });
  expect(screen.getByRole("link", { name: "Quelle" }).getAttribute("href")).toBe("https://quelle.example/1");
  const frame = document.querySelector("iframe")!;
  expect(frame.getAttribute("sandbox")).not.toMatch(/allow-(scripts|same-origin)/);
  expect(frame.getAttribute("srcdoc")).toContain(answer.suggestions);
  // Changing the question takes the old answer away, and closing leaves nothing behind.
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Anders" } });
  expect(screen.queryByText("Antwort von Google.")).toBeNull();
  view.unmount();
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/Preise|Antwort/);
});
