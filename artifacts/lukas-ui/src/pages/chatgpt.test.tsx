// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import ChatGPTPlan from "./chatgpt";
import { serverMock } from "@/test/mock-server";
import { LanguageProvider } from "@/lib/i18n";

it("submits only an explicit plan task and stops at a usage limit", async () => {
  sessionStorage.clear();
  let job: object | undefined;
  const calls = serverMock((r) => {
    if (r.pfad === "/plan/start")
      return { body: { key: "tab-session", code: "one-time" } };
    if (r.pfad === "/plan/status")
      return {
        body: { models: ["synthetic"], remaining: 10, online: true, job },
      };
    if (r.pfad === "/plan/submit")
      job = { model: "synthetic", state: "limit", id: "requested" };
    return { body: {} };
  });
  const user = userEvent.setup();
  render(
    <LanguageProvider start="de">
      <ChatGPTPlan />
    </LanguageProvider>,
  );
  await user.click(screen.getByText("Kopplung starten"));
  const text = await screen.findByRole("textbox");
  expect(sessionStorage.getItem("lukas.plan.session")).not.toContain(
    "one-time",
  );
  await user.type(text, "Schreibe einen Test");
  expect(calls.some((r) => r.pfad === "/plan/submit")).toBe(false);
  await user.click(screen.getByText("Mit Abo starten"));
  await screen.findByText(/Pausiert/);
  expect(calls.filter((r) => r.pfad === "/plan/submit")).toHaveLength(1);
  expect(calls.find((r) => r.pfad === "/plan/submit")?.body).toMatchObject({
    key: "tab-session",
    model: "synthetic",
    prompt: "Schreibe einen Test",
  });
  expect(calls.every((r) => r.pfad.startsWith("/plan/"))).toBe(true);
  await user.click(screen.getByText("Trennen und Ergebnis löschen"));
  await waitFor(() =>
    expect(sessionStorage.getItem("lukas.plan.session")).toBeNull(),
  );
});
