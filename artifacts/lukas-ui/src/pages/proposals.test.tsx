// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SprachProvider as LanguageProvider } from "@/lib/i18n";
import Proposals from "./proposals";

const proposal = {
  id: 8,
  title: "Add a validator",
  repo: "example/project",
  targetBranch: "main",
  summary: "Test a change",
  reasoning: "Quality",
  files: [{ path: "index.ts", content: "export {}" }],
  createdAt: "2026-12-19T13:40:00Z",
  comment: null,
  decidedAt: null,
};
const submission = {
  repository: "example/project",
  target: "main",
  branch: "lukas/vorschlag-8",
  commit: "c".repeat(40),
};

function show(
  start: "de" | "en",
  initial: string,
  answer = "accepted",
  options: { link?: string; error?: number } = {},
) {
  const writes: { path: string; body: unknown }[] = [];
  let row: Record<string, unknown> = {
    ...proposal,
    status: initial,
    pullRequestUrl: options.link,
    submission: initial === "pending" ? null : submission,
  };
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      if (options.error)
        return Response.json(
          { error: "Review proposal status." },
          { status: options.error },
        );
      row = {
        ...row,
        status: answer,
        submission,
        branchName: answer === "accepted" ? submission.branch : null,
      };
      return Response.json(row);
    }
    return Response.json([row]);
  });
  render(
    <LanguageProvider start={start}>
      <Proposals />
    </LanguageProvider>,
  );
  return writes;
}

describe("code proposals", () => {
  it("explains the branch and sends the displayed target with a single approval", async () => {
    const writes = show("en", "pending");
    const button = await screen.findByRole("button", { name: "Accept" });
    expect(screen.getByText(/separate branch/)).toBeInTheDocument();
    expect(
      screen.queryByText(/will go live|directly to/),
    ).not.toBeInTheDocument();
    await userEvent.click(button);
    await waitFor(() =>
      expect(writes).toEqual([
        {
          path: "/api/lukas/proposals/8/accept",
          body: { targetBranch: "main" },
        },
      ]),
    );
    expect(
      await screen.findByText(/Pull request unconfirmed/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
  it("never offers a second approval on uncertainty and recovers via the read-only check", async () => {
    const writes = show("de", "uncertain");
    const button = await screen.findByRole("button", { name: "Branch prüfen" });
    expect(
      screen.queryByRole("button", { name: "Annehmen" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Nichts offen")).not.toBeInTheDocument();
    await userEvent.click(button);
    expect(
      await screen.findByText(/Pull Request unbestätigt/),
    ).toBeInTheDocument();
    expect(writes).toEqual([
      { path: "/api/lukas/proposals/8/check", body: {} },
    ]);
  });
  it("leaves an interrupted proposal visible when a recheck is inconclusive", async () => {
    const writes = show("en", "applying", "accepted", { error: 409 });
    await userEvent.click(
      await screen.findByRole("button", { name: "Check branch" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/status/);
    expect(writes).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Accept" }),
    ).not.toBeInTheDocument();
  });
  it.each([
    "https://example.test/other",
    "https://github.com/example/wrong/pull/42",
    "javascript:void(0)",
  ])("never links an unrelated historical URL (%s)", async (link) => {
    show("en", "accepted", "accepted", { link });
    await screen.findByText(proposal.title);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
  it("retains a verified link for the selected repository", async () => {
    const link = "https://github.com/example/project/pull/42";
    show("en", "accepted", "accepted", { link });
    expect(
      await screen.findByRole("link", { name: "View pull request" }),
    ).toHaveAttribute("href", link);
  });
});
