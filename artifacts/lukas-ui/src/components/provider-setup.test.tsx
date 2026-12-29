// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment-options {"url":"https://operator.invalid/plugins"}
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { parseClient } from "./provider-setup";
import Plugins from "@/pages/plugins";
vi.mock("@/components/page", () => ({
  Page: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
const callback = "https://operator.invalid/api/plugins/google/callback";
const second = "https://operator.invalid/api/lukas/mcp/callback";
const web = {
  client_id: "123-app.apps.googleusercontent.com",
  client_secret: "private-demo",
  redirect_uris: [callback, second],
  project_id: "never-submit",
};
let saved = false;
let payload: Record<string, unknown>;
let vault = true;
let site = callback;
beforeEach(() => {
  saved = false;
  site = callback;
  vault = true;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, opts) => {
    // Without a Google app the server refuses to start the sign-in and says what is missing.
    if (String(url).endsWith("/mcp") && !opts?.body) return Response.json({ callbackUrl: second, servers: [] });
    if (String(url).endsWith("/mcp")) return Response.json({ id: 5, status: "new" });
    if (String(url).endsWith("/connect")) return Response.json({ error: "google_app_missing" }, { status: 409 });
    if (String(url).endsWith("/plugin-use")) return Response.json({ plugins: [], ready: [] });
    const path = String(url).split("/plugins")[1];
    if (path === "/setup/google") {
      payload = JSON.parse(String(opts?.body));
      saved = true;
      return Response.json({ saved });
    }
    if (path) throw Error("unexpected request");
    return Response.json({
      registry: false,
      vault,
      servers: [],
      studioTools: [],
      actions: [],
      setup: {
        callback: site,
        google: {
          source: saved ? "dashboard" : "missing",
          revision: saved ? 1 : 0,
        },
        "google-ads": { source: "missing", revision: 0 },
        "meta-ads": { source: "missing", revision: 0 },
      },
      plugins: ["gmail", "drive", "google-ads", "meta-ads", "higgsfield"].map(
        (id) => ({
          id,
          ready:
            id === "higgsfield" || (saved && ["gmail", "drive"].includes(id)),
          connected: false,
          revision: 0,
        }),
      ),
    });
  });
});

it("imports only the two required values from a matching web client", () => {
  expect(parseClient(JSON.stringify({ web }), callback)).toEqual({
    clientId: web.client_id,
    clientSecret: web.client_secret,
  });
  for (const sample of [
    { installed: web },
    { web: { ...web, redirect_uris: [] } },
    { web: { ...web, client_id: "unrelated" } },
    { web: { ...web, client_secret: null } },
  ])
    expect(() => parseClient(JSON.stringify(sample), callback)).toThrow();
  // An app that does not know the address for chats would only fail later, at Google.
  expect(() => parseClient(JSON.stringify({ web: { ...web, redirect_uris: [callback] } }), callback, second)).toThrow();
  expect(parseClient(JSON.stringify({ web }), callback, second).clientId).toBe(web.client_id);
});

it("asks for the Google app once and then offers each service its own sign-in", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider start="de">
      <Plugins />
    </LanguageProvider>,
  );
  await user.click(await screen.findByText("Gmail"));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByText(callback)).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Gmail verbinden" }));
  expect(await dialog.findByText(callback)).toBeVisible();
  expect(dialog.getByText(second)).toBeVisible();
  expect(dialog.getByText("Google einmal einrichten")).toBeVisible();
  const file = new File([JSON.stringify({ web })], "web-client.json", {
    type: "application/json",
  });
  if (!file.text)
    Object.defineProperty(file, "text", {
      value: async () => JSON.stringify({ web }),
    });
  await user.upload(dialog.getByLabelText(/JSON-Datei/), file);
  await user.click(
    dialog.getByRole("button", { name: "Einrichtung sicher speichern" }),
  );
  await waitFor(() => expect(saved).toBe(true));
  expect(payload).toEqual({
    clientId: web.client_id,
    clientSecret: web.client_secret,
    redirectUri: callback,
    revision: 0,
  });
  expect(await dialog.findByRole("button", { name: /Anmeldung fortsetzen|Gmail verbinden/ })).toBeVisible();
  expect(document.body.textContent).not.toContain("private-demo");
  await user.click(dialog.getByRole("button", { name: "Schließen" }));
  await user.type(screen.getByRole("searchbox"), "Google Ads");
  await user.click(screen.getByText("Google Ads"));
  expect(
    within(screen.getByRole("dialog")).getByLabelText("Entwicklertoken"),
  ).toBeVisible();
});

it("does not accept app secrets without a vault", async () => {
  vault = false;
  const user = userEvent.setup();
  render(
    <LanguageProvider start="en">
      <Plugins />
    </LanguageProvider>,
  );
  await user.click(await screen.findByText("Google Drive"));
  await user.click(screen.getByRole("button", { name: "Connect Google Drive" }));
  expect(await screen.findByText(/enable the encrypted vault/)).toBeVisible();
  expect(document.querySelector('input[type="file"]')).toBeNull();
});
it("withholds the setup form on another host", async () => {
  site = "https://other.invalid/api/plugins/google/callback";
  const user = userEvent.setup();
  render(
    <LanguageProvider start="en">
      <Plugins />
    </LanguageProvider>,
  );
  await user.click(await screen.findByText("Gmail"));
  await user.click(screen.getByRole("button", { name: "Connect Gmail" }));
  expect(await screen.findByText(/Check LUKAS_PUBLIC_URL/)).toBeVisible();
  expect(document.querySelector('input[type="file"]')).toBeNull();
});
