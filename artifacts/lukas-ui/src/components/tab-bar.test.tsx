// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { TabBar } from "./tab-bar";
import type { AreaId } from "@/lib/navigation";

const bar = (current: AreaId | undefined, more = () => {}) => <TabBar current={current} pending={2} onMore={more} />;
const pill = (root: HTMLElement) => root.querySelector<HTMLElement>(".app-tabbar-pille")!;

it("shows symbols only, but every place keeps its name", () => {
  render(bar("start"));
  expect(screen.getAllByRole("link").map(link => link.textContent)).toEqual(["Übersicht", "Chat", "2Posteingang", "Telefon"]);
  expect(screen.getByRole("link", { name: "Übersicht" })).toHaveAttribute("aria-current", "page");
});

it("moves the pill in the direction of the new place", () => {
  const { container, rerender } = render(bar("start"));
  const at = () => [pill(container).style.getPropertyValue("--i"), pill(container).dataset.vor];
  rerender(bar("telefon")); expect(at()).toEqual(["3", "true"]);
  rerender(bar("chat")); expect(at()).toEqual(["1", "false"]);
  // Everything without its own symbol belongs to "More".
  rerender(bar("wissen")); expect(at()).toEqual(["4", "true"]);
  expect(container.querySelector('[aria-current="page"]')).toBeNull();
  rerender(bar(undefined)); expect(pill(container).hidden).toBe(true);
});

it("opens the menu", async () => {
  const more = vi.fn();
  render(bar("start", more));
  await userEvent.setup().click(screen.getByRole("button", { name: "Mehr" }));
  expect(more).toHaveBeenCalledOnce();
});
