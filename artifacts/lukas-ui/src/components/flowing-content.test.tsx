// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, render, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { FlowingContent, type FlowHandle } from "./flowing-content";

it("shows a sentence step by step and is complete when it says so", async () => {
  const handle = createRef<FlowHandle>(), text = "Im **November** waren es 18.420 Euro, das sind sechs Prozent mehr als im Oktober.";
  const { container } = render(<FlowingContent ref={handle} text={text} />);
  const seen: string[] = [];
  const watch = new MutationObserver(() => seen.push(container.textContent ?? ""));
  watch.observe(container, { childList: true, subtree: true, characterData: true });
  await waitFor(() => expect(seen.length).toBeGreaterThan(5));
  expect(container.textContent!.length).toBeLessThan(60);
  expect(container.textContent).not.toContain("*");
  await act(() => handle.current!.finish());
  expect(container.textContent).toBe(text.replaceAll("*", ""));
  watch.disconnect();
});

it("shows everything at once with reduced motion", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(query => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  const { container } = render(<FlowingContent text="Ein ganzer Satz auf einmal." />);
  await waitFor(() => expect(container.textContent).toBe("Ein ganzer Satz auf einmal."));
  vi.restoreAllMocks();
});
