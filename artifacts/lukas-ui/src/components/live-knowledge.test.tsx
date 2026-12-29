// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { LiveKnowledge } from "./live-knowledge";
import { serverMock } from "@/test/mock-server";

const now = Date.now();
const site = { url: "https://studio.example.org/llms.txt", kind: "site", text: "Website from 490 €", checkedAt: now, loadedAt: now - 180_000, changedAt: now, error: null };
const github = { url: "https://github.com/anna-example", kind: "github", text: "", checkedAt: now, loadedAt: null, changedAt: null, error: "not reachable" };

describe("Live knowledge", () => {
  it("names each page with its state and checks on demand", async () => {
    let checked = false;
    const calls = serverMock((r) => {
      if (r.methode === "POST") checked = true;
      return { body: { quellen: checked ? [site, { ...github, text: "- planner", loadedAt: now, error: null }] : [site, github] } };
    });
    render(<LiveKnowledge />);
    const link = await screen.findByRole("link", { name: "studio.example.org" });
    expect(link).toHaveAttribute("href", "https://studio.example.org");
    expect(screen.getByText("Geprüft vor 3 Minuten")).toBeInTheDocument();
    expect(screen.getByText("Nicht erreichbar")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Jetzt prüfen/ }));
    expect(calls.some((r) => r.methode === "POST" && r.pfad === "/lukas/firmenwissen/quellen/pruefen")).toBe(true);
    expect(screen.queryByText("Nicht erreichbar")).not.toBeInTheDocument();
  });

  it("keeps the last text visible as such during an outage", async () => {
    serverMock(() => ({ body: { quellen: [{ ...site, error: "HTTP 503" }] } }));
    render(<LiveKnowledge />);
    expect(await screen.findByText("Geladen vor 3 Minuten, gerade nicht erreichbar")).toBeInTheDocument();
  });

  it("says nothing when no website shows the chat", async () => {
    const calls = serverMock(() => ({ body: { quellen: [] } }));
    const { container } = render(<LiveKnowledge />);
    await expect.poll(() => calls.length).toBe(1);
    expect(container).toBeEmptyDOMElement();
  });
});
