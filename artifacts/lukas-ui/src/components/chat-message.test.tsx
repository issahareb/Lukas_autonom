// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OwnText } from "./chat-message";

describe("Chat links in operator messages", () => {
  it("preserves the displayed text and explicit public HTTP(S) links", () => {
    const text = "Read https://example.org/items?x=a&y=2 then http://example.test";
    const { container } = render(<OwnText text={text} />);
    expect(container.textContent).toBe(text);
    expect(screen.getAllByRole("link").map(a => a.getAttribute("href"))).toEqual([
      "https://example.org/items?x=a&y=2", "http://example.test/",
    ]);
    for (const a of screen.getAllByRole("link")) expect(a.getAttribute("rel")).toContain("noreferrer");
  });

  it("keeps malformed links, credentials, markup and other protocols as text", () => {
    const text = 'https://user@example.test https://[ https://bad.test/<tag> file:///paper.txt';
    const { container } = render(<OwnText text={text} />);
    expect(container.textContent).toBe(text);
    expect(container.querySelector("a,tag")).toBeNull();
  });
});
