// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import {
  sourceCardStep,
  type SourceCard,
} from "@workspace/lukas-core/agent/source-card";
import { SourceReview } from "./source-review";

const card: SourceCard = {
  links: [
    { host: "first.example", kind: "page", quote: "found" },
    { host: "first.example", kind: "page", quote: "missing" },
    { host: "second.example", kind: "listing", quote: "unverified" },
    { host: "third.example", kind: "data", quote: "none" },
    { host: "fourth.example", kind: "unread", quote: "unverified" },
  ],
  repeatedHost: true,
  repeatedQuote: true,
  truncated: true,
};

describe("source review", () => {
  it("counts only page reads and separates warnings from evidence in English", () => {
    render(
      <LanguageProvider start="en">
        <SourceReview steps={[sourceCardStep(card)]} />
      </LanguageProvider>,
    );
    expect(screen.getByText("Source check")).toBeTruthy();
    expect(screen.getByText("Page text read for 2 of 5 links")).toBeTruthy();
    const rows = screen.getAllByRole("listitem", { hidden: true });
    expect(rows).toHaveLength(5);
    expect(within(rows[0]).getByText("Quote found in excerpt")).toBeTruthy();
    expect(within(rows[1]).getByText("Quote absent from excerpt")).toBeTruthy();
    expect(within(rows[2]).getByText("Search result only")).toBeTruthy();
    expect(within(rows[3]).getByText("Structured data only")).toBeTruthy();
    expect(
      within(rows[4]).getByText("No matching read this turn"),
    ).toBeTruthy();
    expect(screen.getByText(/same host/i)).toBeTruthy();
    expect(screen.getByText(/same quote/i)).toBeTruthy();
    expect(screen.getByText(/partial check/i)).toBeTruthy();
    expect(screen.queryAllByRole("link", { hidden: true })).toHaveLength(0);
  });
  it("distinguishes no citations from a verified answer in German", () => {
    render(
      <LanguageProvider start="de">
        <SourceReview
          steps={[
            sourceCardStep({
              ...card,
              links: [],
              repeatedQuote: false,
              repeatedHost: false,
              truncated: false,
            }),
          ]}
        />
      </LanguageProvider>,
    );
    expect(screen.getByText("Quellencheck")).toBeTruthy();
    expect(
      screen.getByText("Keine prüfbaren Links in der Antwort"),
    ).toBeTruthy();
    expect(screen.queryAllByRole("listitem", { hidden: true })).toHaveLength(0);
    expect(screen.getByText(/keine Faktenprüfung/i)).toBeTruthy();
  });
  it("rejects fake steps, malformed hosts, contradictory labels and duplicate reports", () => {
    const step = sourceCardStep(card);
    for (const bad of [
      [],
      [step, step],
      [{ ...step, tool: "web_search" }],
      [{ ...step, ok: false }],
      [
        sourceCardStep({
          ...card,
          links: [{ host: "bad.invalid/x", kind: "page", quote: "found" }],
        }),
      ],
      [
        sourceCardStep({
          ...card,
          links: [{ host: "bad.invalid", kind: "listing", quote: "found" }],
        }),
      ],
    ]) {
      const { container, unmount } = render(
        <LanguageProvider start="en">
          <SourceReview steps={bad} />
        </LanguageProvider>,
      );
      expect(container.textContent).toBe("");
      unmount();
    }
  });
});
