// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StudioServices } from "./studio-services";

const answer = (servers: object[], status: object = {}) => vi.stubGlobal("fetch", vi.fn(async (url: string) =>
  Response.json(String(url).endsWith("/mcp") ? { servers } : { plugins: [], studioTools: [], studioEnv: false, ...status })));
const kling = { id: 1, app: "kling", name: "Kling", status: "connected", tools: [{ name: "text_to_video", granted: true, enabled: true }] };

it("asks for a service first and leads to exactly these plugins", async () => {
  answer([{ ...kling, app: "notion" }]);
  render(<StudioServices />);
  expect(await screen.findByRole("heading", { name: "Verbinde einen Dienst für Bilder und Videos" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Passende Plugins zeigen" })).toHaveAttribute("href", "/plugins?group=media");
});

it("names what is connected, also Higgsfield without a sign-in of its own", async () => {
  answer([], { studioEnv: true });
  render(<StudioServices />);
  expect(await screen.findByText("Higgsfield")).toBeVisible();
  expect(screen.queryByRole("heading")).toBeNull();
});

it("claims nothing while it is unknown what is connected", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
  render(<StudioServices />);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("link", { name: "Foto- und Videodienste" })).toBeVisible();
  expect(screen.queryByRole("heading")).toBeNull();
});
