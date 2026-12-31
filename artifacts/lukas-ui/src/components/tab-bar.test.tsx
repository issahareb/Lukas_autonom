// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { TabBar } from "./tab-bar";
import type { AreaId } from "@/lib/navigation";

const bar = (current: AreaId | undefined, tools = () => {}, home = "/chat", pending = 2) => <TabBar current={current} home={home} pending={pending} onTools={tools} />;
const pill = (root: HTMLElement) => root.querySelector<HTMLElement>(".app-tabbar-pille")!;

it("shows symbols only, but every place keeps its name", () => {
  const { rerender } = render(bar("start"));
  expect(screen.getAllByRole("link").map(link => link.textContent)).toEqual(["Home", "Ziele"]);
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("button", { name: "Werkzeuge, 2 offen" })).toBeVisible();
  rerender(bar("start", () => {}, "/chat", 0));
  expect(screen.getByRole("button", { name: "Werkzeuge" })).toHaveTextContent(/^Werkzeuge$/);
});

it("leads home to the open conversation, and from there to the start page", () => {
  const { rerender } = render(bar("ziele"));
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/chat");
  rerender(bar("chat", () => {}, "/"));
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
});

it("moves the pill in the direction of the new place", () => {
  const { container, rerender } = render(bar("start"));
  const at = () => [pill(container).style.getPropertyValue("--i"), pill(container).dataset.vor];
  // Everything without a symbol of its own belongs to the tools.
  rerender(bar("wissen")); expect(at()).toEqual(["2", "true"]);
  expect(container.querySelector('[aria-current="page"]')).toBeNull();
  rerender(bar("ziele")); expect(at()).toEqual(["1", "false"]);
  rerender(bar(undefined)); expect(pill(container).hidden).toBe(true);
});

it("opens the tools", async () => {
  const tools = vi.fn();
  render(bar("start", tools));
  await userEvent.setup().click(screen.getByRole("button", { name: /Werkzeuge/ }));
  expect(tools).toHaveBeenCalledOnce();
});
