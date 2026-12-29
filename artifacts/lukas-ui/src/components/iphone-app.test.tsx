// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encode } from "uqr";
import { IPhoneApp, pairingLink } from "./iphone-app";
import { LanguageProvider } from "@/lib/i18n";

const show = () => render(<LanguageProvider start="en"><IPhoneApp /></LanguageProvider>);
beforeEach(() => { vi.useFakeTimers(); localStorage.setItem("lukas_token", "ge heim&=#ü"); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

it("writes a link the app can read, also with special characters", () => {
  const link = new URL(pairingLink("https://lukas.example.com", "ge heim&=#ü"));
  expect([link.protocol, link.host]).toEqual(["lukas:", "connect"]);
  expect(link.searchParams.get("server")).toBe("https://lukas.example.com");
  expect(link.searchParams.get("code")).toBe("ge heim&=#ü");
});

it("shows the code only after a click and hides it after a minute", () => {
  show();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show the code" }));
  const picture = screen.getByRole("img", { name: "Code for the iPhone app" });
  const { data, size } = encode(pairingLink(location.origin, "ge heim&=#ü"), { ecc: "M", border: 4 });
  expect(picture).toHaveAttribute("viewBox", `0 0 ${size} ${size}`);
  expect(picture.querySelector("path")!.getAttribute("d")!.match(/M/g)).toHaveLength(data.flat().filter(Boolean).length);
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

it("hides the code as soon as the tab goes into the background", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Show the code" }));
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  vi.restoreAllMocks();
});

it("says what is missing without an access code", () => {
  localStorage.clear();
  show();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByText(/LUKAS_API_TOKEN/)).toBeInTheDocument();
});
