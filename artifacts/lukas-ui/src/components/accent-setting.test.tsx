// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AccentSetting } from "./accent-setting";
import cases from "@/lib/accent-cases.json";
import { accentOf, applyAccent, contrast, ICE, LIME, savedAccent } from "@/lib/accent";
import { serverMock } from "@/test/mock-server";
import { LanguageProvider } from "@/lib/i18n";

const sheet = () => document.getElementById("lukas-accent")?.textContent ?? "";
const show = () => render(<LanguageProvider start="en"><AccentSetting /></LanguageProvider>);
afterEach(() => applyAccent(LIME));

describe("One colour becomes everything that is Lukas", () => {
  it("does the same sums as the app", () => {
    for (const [hex, result] of Object.entries(cases)) expect(accentOf(hex), hex).toEqual(result);
  });

  it("stays readable, whatever colour is chosen", () => {
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      const hex = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join(""), a = accentOf(hex);
      expect(contrast(a.glow, "#0a0b09"), `${hex} eyes on glass`).toBeGreaterThan(7);
      expect(contrast(a.glow, "#1d1e1b"), `${hex} ink on his light`).toBeGreaterThan(4.5);
      expect(contrast(a.text, "#fefefc"), `${hex} link on paper`).toBeGreaterThan(4.5);
      expect(contrast(a.text, a.soft), `${hex} link on its tint`).toBeGreaterThan(4.5);
      expect(contrast(a.darkText, a.darkSoft), `${hex} link in the dark`).toBeGreaterThan(4.5);
    }
  });

  it("takes only colours and remembers the choice for the next visit", () => {
    applyAccent(ICE);
    expect(savedAccent()).toBe(ICE);
    expect(sheet()).toContain("--hd-glow:#a9c4ff");
    applyAccent("#FF9E8A");
    expect(savedAccent()).toBe("#ff9e8a");
    expect(sheet()).toContain("--hd-glow:#ff9e8a");
    applyAccent("red;}body{display:none");
    expect(savedAccent()).toBe(LIME);
    expect(sheet()).toBe("");
    localStorage.setItem("lukas_farbe", "url(x)");
    expect(savedAccent()).toBe(LIME);
  });
});

describe("Choosing his colour", () => {
  it("shows a tapped colour at once and saves it", async () => {
    const calls = serverMock((r) => (r.pfad === "/lukas/betrieb" ? { body: {} } : undefined));
    show();
    expect(screen.getByRole("button", { name: "Lime" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Coral" }));
    expect(sheet()).toContain("--hd-glow:#ff9e8a");
    expect(screen.getByRole("button", { name: "Coral" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(calls.filter((c) => c.methode === "PUT").map((c) => c.body)).toEqual([{ farbe: "#ff9e8a" }]));
  });

  it("follows the hand in the colour field and saves only where it rests, also when the page closes", async () => {
    const calls = serverMock((r) => (r.pfad === "/lukas/betrieb" ? { body: {} } : undefined));
    const page = show(), field = screen.getByLabelText("Your own colour");
    fireEvent.change(field, { target: { value: "#123456" } });
    fireEvent.change(field, { target: { value: "#654321" } });
    expect(sheet()).toContain(`--hd-glow:${accentOf("#654321").glow}`);
    expect(calls).toHaveLength(0);
    page.unmount();
    await waitFor(() => expect(calls.map((c) => c.body)).toEqual([{ farbe: "#654321" }]));
  });

  it("goes back to the saved colour when the server refuses, and says so", async () => {
    serverMock((r) => (r.pfad === "/lukas/betrieb" ? { status: 500, body: { error: "Nope" } } : undefined));
    show();
    await userEvent.click(screen.getByRole("button", { name: "Mint" }));
    expect(await screen.findByText(/Nope|failed/i)).toBeInTheDocument();
    expect(savedAccent()).toBe(LIME);
    expect(screen.getByRole("button", { name: "Lime" })).toHaveAttribute("aria-pressed", "true");
  });
});
