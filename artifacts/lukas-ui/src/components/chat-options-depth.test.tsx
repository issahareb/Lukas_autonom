// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { ModelMenu, type ChatChoice } from "./chat-options";

function Picker() {
  const [choice, setChoice] = useState<ChatChoice>({ modell: "auto", denktiefe: "high" });
  return <LanguageProvider start="en"><ModelMenu choice={choice} onChange={setChoice} used={null} /></LanguageProvider>;
}

afterEach(() => vi.unstubAllGlobals());

async function openPicker(reduce = false) {
  vi.stubGlobal("fetch", async () => Response.json({ anbieter: [] }));
  vi.stubGlobal("matchMedia", () => ({ matches: reduce }));
  const user = userEvent.setup();
  render(<Picker />);
  await user.click(screen.getByTestId("button-model"));
  return user;
}

it("plays each upper level on demand, replays a repeat tap and leaves the other levels still", async () => {
  const user = await openPicker();
  const effect = () => document.querySelector(".depth-flare");
  expect(effect()).toBeNull();
  for (const [label, level] of [["High", "high"], ["Very high", "xhigh"], ["Maximum", "max"]]) {
    const button = screen.getByRole("radio", { name: label });
    await user.click(button);
    const first = effect();
    expect(first).toHaveAttribute("data-level", level);
    expect(first).toHaveAttribute("aria-hidden", "true");
    await user.click(button);
    expect(effect()).toHaveAttribute("data-level", level);
    expect(effect()).not.toBe(first);
    expect(button).toHaveFocus();
  }
  for (const name of ["Medium", "Low", "Auto"]) {
    await user.click(screen.getByRole("radio", { name }));
    expect(effect()).toBeNull();
  }
});

it("respects reduced motion without disabling the selection", async () => {
  const user = await openPicker(true);
  const max = screen.getByRole("radio", { name: "Maximum" });
  await user.click(max);
  expect(max).toHaveAttribute("aria-checked", "true");
  expect(document.querySelector(".depth-flare")).toBeNull();
});
