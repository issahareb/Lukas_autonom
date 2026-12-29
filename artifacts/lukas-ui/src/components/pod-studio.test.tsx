// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { PodStudio, studioTarget } from "./pod-studio";
afterEach(() => {
  localStorage.removeItem("lukas.studio.pod.v1");
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});
it("only accepts Pod IDs and has no path for sending studio data", () => {
  for (const bad of [
    "",
    "abc/defabc123456",
    "https://example.org",
    "x'.invalid123",
    "a.bbbbbbbbbbbb",
    "aaaaaaaaaaaa?x",
    "abc123456789@other",
  ])
    expect(studioTarget(bad)).toBe("");
  history.replaceState(null, "", "/studio#pod=abcdefghijklmn");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<PodStudio onCloud={() => {}} />);
  const link = screen.getByRole("link");
  expect(link).toHaveAttribute(
    "href",
    "https://abcdefghijklmn-8188.proxy.runpod.net/lukas-studio-v1/index.html",
  );
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(fetch).not.toHaveBeenCalled();
  expect(localStorage.getItem("lukas.studio.pod.v1")).toBeNull();
});
it("never silently switches away from a saved Pod", () => {
  localStorage.setItem("lukas.studio.pod.v1", "abcdefghijklmn");
  history.replaceState(null, "", "/studio#pod=opqrstuvwxyz");
  render(<PodStudio onCloud={() => {}} />);
  expect(screen.getByRole("link").getAttribute("href")).toContain(
    "abcdefghijklmn-8188",
  );
  fireEvent.click(screen.getByText("Ändern"));
  fireEvent.change(screen.getByPlaceholderText("Pod ID"), {
    target: { value: "bad.example.org" },
  });
  expect(screen.queryByRole("link")).toBeNull();
});
