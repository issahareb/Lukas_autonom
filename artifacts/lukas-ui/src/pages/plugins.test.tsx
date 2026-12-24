// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import Plugins from "./plugins";
vi.mock("@/components/page", () => ({
  Page: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

const campaign = {
  id: "456",
  name: "Bikes",
  status: "active",
  budget: 750,
  spend: 135,
  clicks: 0,
  currency: "EUR",
};
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, opts) => {
    const path = String(url).split("/plugins")[1];
    calls.push(path);
    if (String(url).endsWith("/api/lukas/mcp"))
      return Response.json({ id: 42 });
    if (path === "/registry")
      return Response.json({
        entries: [
          {
            name: "com.example/service",
            version: "1",
            domain: "example.com",
            url: "https://mcp.example.com/",
            title: "Example",
          },
        ],
      });
    if (!path)
      return Response.json({
        registry: true,
        servers: [],
        plugins: ["gmail", "drive", "google-ads", "meta-ads", "higgsfield"].map(
          (id) => ({
            id,
            ready: true,
            connected: id === "meta-ads",
            revision: 1,
          }),
        ),
        vault: true,
        studioTools: [],
        writes: true,
        actions: [],
      });
    if (path === "/meta-ads/read")
      return Response.json({
        account: "123",
        campaigns: [campaign],
        revision: 1,
      });
    if (path === "/meta-ads/review")
      return Response.json({
        ...campaign,
        nonce: "unique",
        operation: "pause",
        account: "123",
        previous: "active",
        cents: null,
      });
    if (
      path === "/meta-ads/confirm" &&
      opts?.body === JSON.stringify({ nonce: "unique" })
    )
      return Response.json({ outcome: "verified" });
    return new Response("", { status: 409 });
  });
});

it("filters locally and explains metadata access before requesting permission", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider start="de">
      <Plugins />
    </LanguageProvider>,
  );
  await user.click(await screen.findByText("Meine Plugins"));
  expect(screen.queryByText("Gmail")).toBeNull();
  expect(screen.getByText("Meta Ads")).toBeVisible();
  await user.click(screen.getByText("Alle Plugins"));
  await user.type(screen.getByRole("searchbox"), "gmail");
  expect(screen.queryByText("Meta Ads")).toBeNull();
  await user.click(screen.getByText("Gmail"));
  expect(screen.getByText(/Kein Nachrichtentext/)).toBeVisible();
  expect(calls).toEqual([""]);
});
it("offers the Studio and never launches a render while browsing", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider start="en">
      <Plugins />
    </LanguageProvider>,
  );
  await user.click(await screen.findByText("Higgsfield"));
  expect(screen.getByText("Open Studio").closest("a")).toHaveAttribute(
    "href",
    "/studio",
  );
  expect(screen.getByText(/Generation may cost credits/)).toBeVisible();
  expect(calls).toEqual([""]);
});
it("separates viewing, review and confirmation", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider start="en">
      <Plugins />
    </LanguageProvider>,
  );
  await user.click(await screen.findByText("Meta Ads"));
  const modal = within(screen.getByRole("dialog"));
  for (const action of ["Load campaigns", "Review options", "Pause campaign"])
    await user.click(await modal.findByText(action));
  expect(await modal.findByText(/may incur costs/)).toBeVisible();
  expect(calls).toEqual(["", "/meta-ads/read", "", "/meta-ads/review"]);
  await user.click(modal.getByText("Confirm this change"));
  expect(
    await modal.findByText("Change verified with the provider."),
  ).toBeVisible();
  expect(calls.filter((p) => p.endsWith("confirm"))).toHaveLength(1);
});

it("only submits public search on request and rechecks the exact listing before adding", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider start="en">
      <Plugins />
    </LanguageProvider>,
  );
  await user.type(await screen.findByRole("searchbox"), "Example");
  expect(calls).toEqual([""]);
  await user.click(screen.getByText("Search the registry"));
  const review = await screen.findByText("Review connection");
  const card = review.closest("article")!;
  expect(card.firstElementChild).toHaveTextContent("Example");
  expect(within(card).getByText("example.com")).toBeVisible();
  expect(within(card).queryByText(/com.example\/service/)).toBeNull();
  await user.click(review);
  expect(within(card).getByText("com.example/service · 1")).toBeVisible();
  expect(screen.getByText(/zero tools/)).toBeVisible();
  expect(calls).toEqual(["", "/registry"]);
  await user.click(screen.getByText("Add to my plugins"));
  expect(await screen.findByText(/Manage connection/)).toBeVisible();
  expect(fetch).toHaveBeenNthCalledWith(
    3,
    "/api/lukas/mcp",
    expect.objectContaining({
      body: JSON.stringify({
        registry: {
          name: "com.example/service",
          url: "https://mcp.example.com/",
          version: "1",
        },
      }),
    }),
  );
});
