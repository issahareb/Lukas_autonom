// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { pluginApps } from "@workspace/lukas-core/plugin-apps";
import { beforeEach, expect, it, vi } from "vitest";
import { clearHandoff, readHandoff } from "@/lib/chat-draft";
import { LanguageProvider } from "@/lib/i18n";
import { pluginCatalog } from "@/lib/plugin-catalog";
import { PluginIcon } from "@/components/plugin-icon";
import Plugins from "./plugins";
vi.mock("@/components/page", () => ({
  Page: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

const campaign = { id: "456", name: "Bikes", status: "active", budget: 750, spend: 135, clicks: 0, currency: "EUR" };
const notion = {
  id: 7, app: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", status: "connected", lastError: null,
  tools: [{ name: "notion-search" }, { name: "notion-create-pages" }], readingTools: ["notion-search"],
  permittedTools: [] as string[], directTools: [] as string[], accessRevision: "a".repeat(64), riskTier: "R2", enabled: true,
};
type Call = { path: string; method: string; body?: unknown };
let calls: Call[], services: (typeof notion)[], use: unknown, connectAnswer: () => Response, assign: ReturnType<typeof vi.fn>;
const paths = () => calls.map(call => (call.method === "GET" ? "" : call.method + " ") + call.path);
const opening = ["/plugins", "/lukas/mcp", "/lukas/plugin-use"];

beforeEach(() => {
  calls = []; services = [];
  use = { plugins: [], ready: ["mail"] };
  connectAnswer = () => Response.json({ status: "authorize", authorizationUrl: "https://auth.example.com/start" });
  sessionStorage.clear();
  const pending = readHandoff(); if (pending) clearHandoff(pending.id);
  assign = vi.fn();
  vi.stubGlobal("location", Object.assign(new URL("http://localhost/plugins"), { assign }));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { if (this.open) { this.open = false; this.dispatchEvent(new Event("close")); } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, opts) => {
    const path = String(url).split("/api")[1], method = opts?.method ?? "GET";
    const body = opts?.body ? JSON.parse(String(opts.body)) : undefined;
    calls.push({ path, method, body });
    if (path === "/lukas/plugin-use") return use ? Response.json(use) : new Response("", { status: 503 });
    if (path === "/lukas/mcp" && method === "GET") return Response.json({ callbackUrl: "https://lukas.example.com/api/lukas/mcp/callback", servers: services });
    if (path === "/lukas/mcp") return Response.json(body.app ? { ...notion, app: body.app, status: "new", tools: [] } : { id: 42 });
    if (path === "/lukas/mcp/7/connect") return connectAnswer();
    if (path === "/lukas/mcp/7" && method === "PATCH") {
      services = services.map(service => ({ ...service, ...(body.access ? { permittedTools: body.access.tools, directTools: body.access.direct } : {}), ...("enabled" in body ? { enabled: body.enabled } : {}) }));
      return Response.json(services[0]);
    }
    if (path === "/lukas/mcp/7" && method === "DELETE") { services = []; return new Response(null, { status: 204 }); }
    if (path === "/plugins/registry") return Response.json({ entries: [{ name: "com.example/service", version: "1", domain: "example.com", url: "https://mcp.example.com/", title: "Example" }] });
    if (path === "/plugins") return Response.json({
      registry: true, servers: [], vault: true, studioTools: [], writes: true, actions: [],
      plugins: ["gmail", "drive", "google-ads", "meta-ads", "higgsfield"].map(id => ({ id, ready: true, connected: id === "meta-ads", revision: 1 })),
    });
    if (path === "/plugins/meta-ads/read") return Response.json({ account: "123", campaigns: [campaign], revision: 1 });
    if (path === "/plugins/meta-ads/review") return Response.json({ ...campaign, nonce: "unique", operation: "pause", account: "123", previous: "active", cents: null });
    if (path === "/plugins/meta-ads/confirm" && body?.nonce === "unique") return Response.json({ outcome: "verified" });
    return new Response("", { status: 409 });
  });
});
const show = (start: "de" | "en" = "de") => { render(<LanguageProvider start={start}><Plugins /></LanguageProvider>); return userEvent.setup(); };
const openPlugin = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.type(await screen.findByRole("searchbox"), name);
  await user.click(await screen.findByRole("button", { name: new RegExp("^" + name.replace(".", "\\.")) }));
  return within(screen.getByRole("dialog"));
};

it("describes exactly the services the server knows, in both languages and without cryptic names", () => {
  expect(pluginCatalog.map(info => info.id).sort()).toEqual(pluginApps.map(app => app.id).sort());
  for (const info of pluginCatalog) {
    // The kind has to fit what the server can do: only services with an address have a sign-in.
    expect([info.id, info.kind === "connect"]).toEqual([info.id, Boolean(pluginApps.find(app => app.id === info.id)!.url)]);
    for (const words of [info.de, info.en]) {
      expect(words.text.length, info.id).toBeLessThan(70);
      expect(words.can.length, info.id).toBeGreaterThan(1);
      expect(words.prompts.length, info.id).toBeGreaterThan(1);
      expect([words.text, ...words.can, ...words.prompts, words.note ?? ""].join(" ")).not.toMatch(/\bMCP\b|—|\bOAuth\b|\bAPI\b/);
    }
    expect(info.de.prompts).toHaveLength(info.en.prompts.length);
  }
});

it("renders local artwork instead of an initial for every catalog entry", () => {
  for (const info of pluginCatalog) {
    const { container, unmount } = render(<PluginIcon id={info.id} name={info.name} />);
    const image = container.querySelector("img");
    if (image) {
      expect(image.getAttribute("src"), info.id).toMatch(/^(?:\/(?!\/)|data:image\/)/);
      expect(image.alt).toBe("");
    } else {
      expect(container.querySelector("svg path")?.getAttribute("d"), info.id).toBeTruthy();
    }
    unmount();
  }
});

it("puts what fits the operator first and says why", async () => {
  use = { plugins: [{ id: "stripe", reason: "used", count: 4 }, { id: "canva", reason: "mentioned", count: 1 }, { id: "miro", reason: "goal", count: 1 }], ready: ["mail"] };
  show();
  const picks = within((await screen.findByRole("heading", { name: "Für dich" })).closest("section")!).getAllByRole("button");
  expect(picks).toHaveLength(6);
  expect(picks[0]).toHaveTextContent(/Stripe.*In 4 Chats genutzt/);
  expect(picks[1]).toHaveTextContent(/Canva.*Kam in einem Chat vor/);
  expect(picks[2]).toHaveTextContent(/Miro.*Passt zu einem deiner Ziele/);
  expect(picks[3]).toHaveTextContent(/Gmail.*Guter Start/);
  // Nothing appears twice, and the long list stays closed until someone asks for it.
  expect(screen.getAllByText("Stripe")).toHaveLength(1);
  expect(screen.queryByText("Sentry")).toBeNull();
  await userEvent.click(screen.getByText(/Alle \d+ Plugins anzeigen/));
  expect(screen.getByText("Sentry")).toBeVisible();
});

it("keeps working in the usual order when the ranking is not available", async () => {
  use = undefined;
  show();
  const picks = within((await screen.findByRole("heading", { name: "Für dich" })).closest("section")!).getAllByRole("button");
  expect(picks[0]).toHaveTextContent(/Gmail.*Guter Start/);
});

it("filters locally by area, state and words", async () => {
  const user = show();
  await user.click(await screen.findByRole("button", { name: "Verbunden" }));
  expect(screen.getByText("Meta Ads")).toBeVisible();
  expect(screen.getByText("E-Mail-Postfach")).toBeVisible();
  expect(screen.queryByText("Gmail")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Zahlungen" }));
  expect(screen.getByText("PayPal")).toBeVisible();
  expect(screen.queryByText("Meta Ads")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Alle" }));
  await user.type(screen.getByRole("searchbox"), "newsletter");
  expect(screen.getByText("Mailchimp")).toBeVisible();
  expect(paths()).toEqual(opening);
});

it("fills a suggestion into a new chat and never sends it", async () => {
  const user = show();
  const window = await openPlugin(user, "Notion");
  expect(window.getByText("Seiten und Datenbanken lesen")).toBeVisible();
  expect(window.getByText(/erst, wenn die Verbindung steht/)).toBeVisible();
  await user.click(window.getByText(/Welche Aufgaben sind in Notion offen/));
  expect(readHandoff()).toMatchObject({ mode: "draft", content: "Welche Aufgaben sind in Notion offen, und womit sollte ich anfangen?" });
  expect(paths()).toEqual(opening);
});

it("asks for the access before the sign-in and only follows a secure address", async () => {
  const user = show();
  const window = await openPlugin(user, "Notion");
  expect(window.getByLabelText(/Nur nachsehen/)).toBeChecked();
  await user.click(window.getByLabelText(/Nachsehen und erledigen/));
  expect(paths()).toEqual(opening);
  await user.click(window.getByRole("button", { name: "Notion verbinden" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://auth.example.com/start"));
  expect(calls.slice(3).map(call => [call.method, call.path, call.body])).toEqual([["POST", "/lukas/mcp", { app: "notion" }], ["POST", "/lukas/mcp/7/connect", {}]]);
  // Nothing is granted yet. The choice waits in this tab until the provider sent the operator back.
  expect(sessionStorage.getItem("lukas_plugin_access:notion")).toBe("act");
});

it("grants what was chosen once the service is connected", async () => {
  services = [{ ...notion }];
  sessionStorage.setItem("lukas_plugin_access:notion", "act");
  const user = show();
  const window = await openPlugin(user, "Notion");
  await waitFor(() => expect(calls.filter(call => call.method === "PATCH").map(call => call.body)).toEqual([
    { access: { version: 1, revision: notion.accessRevision, tools: ["notion-search", "notion-create-pages"], direct: ["notion-search"] } },
  ]));
  expect(await window.findByLabelText(/Nachsehen und erledigen/)).toBeChecked();
  expect(sessionStorage.getItem("lukas_plugin_access:notion")).toBeNull();
  await user.click(window.getByLabelText(/Nur nachsehen/));
  await waitFor(() => expect(calls.filter(call => call.method === "PATCH").at(-1)!.body).toMatchObject({ access: { tools: ["notion-search"], direct: ["notion-search"] } }));
});

it("never grants anything because of a link, only after a click", async () => {
  services = [{ ...notion }];
  vi.stubGlobal("location", Object.assign(new URL("http://localhost/plugins?connected=1&app=notion"), { assign }));
  const user = show();
  const window = within(await screen.findByRole("dialog"));
  expect(window.getByText("Die Anmeldung hat geklappt. Lukas darf noch nichts.")).toBeVisible();
  expect(paths()).toEqual(opening);
  await user.click(window.getByRole("button", { name: "Zugriff erlauben" }));
  await waitFor(() => expect(calls.find(call => call.method === "PATCH")!.body).toMatchObject({ access: { tools: ["notion-search"], direct: ["notion-search"] } }));
});

it("explains the own Google app when the installation has none", async () => {
  connectAnswer = () => Response.json({ error: "google_app_missing" }, { status: 409 });
  const user = show();
  const window = await openPlugin(user, "Gmail");
  await user.click(window.getByRole("button", { name: "Gmail verbinden" }));
  expect(await window.findByText(/Google-App nicht öffnen/)).toBeVisible();
  expect(assign).not.toHaveBeenCalled();
});

it("does not follow an address without encryption", async () => {
  connectAnswer = () => Response.json({ status: "authorize", authorizationUrl: "http://auth.example.com/start" });
  const user = show();
  const window = await openPlugin(user, "Linear");
  await user.click(window.getByRole("button", { name: "Linear verbinden" }));
  expect(await window.findByRole("alert")).toBeVisible();
  expect(assign).not.toHaveBeenCalled();
});

it("says honestly when a connection failed", async () => {
  connectAnswer = () => Response.json({ error: "no" }, { status: 400 });
  const user = show();
  const window = await openPlugin(user, "Canva");
  await user.click(window.getByRole("button", { name: "Canva verbinden" }));
  expect(await window.findByRole("alert")).toHaveTextContent("Es wurde nichts freigegeben");
});

it("offers the Studio and never launches a render while browsing", async () => {
  const user = show("en");
  const window = await openPlugin(user, "Higgsfield");
  expect(window.getAllByText("Open Studio")[0].closest("a")).toHaveAttribute("href", "/studio");
  expect(window.getByText(/may cost credits at Higgsfield/)).toBeVisible();
  expect(paths()).toEqual(opening);
});

it("separates viewing, review and confirmation", async () => {
  const user = show("en");
  const modal = await openPlugin(user, "Meta Ads");
  for (const action of ["Load campaigns", "Review options", "Pause campaign"])
    await user.click(await modal.findByText(action));
  expect(await modal.findByText(/may incur costs/)).toBeVisible();
  expect(paths()).toEqual([...opening, "POST /plugins/meta-ads/read", ...opening, "POST /plugins/meta-ads/review"]);
  await user.click(modal.getByText("Confirm this change"));
  expect(await modal.findByText("Change verified with the provider.")).toBeVisible();
  expect(paths().filter(p => p.endsWith("confirm"))).toHaveLength(1);
});

it("only submits public search on request and rechecks the exact listing before adding", async () => {
  const user = show("en");
  await user.type(await screen.findByRole("searchbox"), "Example");
  expect(paths()).toEqual(opening);
  await user.click(screen.getByText("Service not listed?"));
  await user.click(screen.getByText("Search the registry"));
  const review = await screen.findByText("Review connection");
  const card = review.closest("article")!;
  expect(card.firstElementChild).toHaveTextContent("Example");
  expect(within(card).getByText("example.com")).toBeVisible();
  expect(within(card).queryByText(/com.example\/service/)).toBeNull();
  await user.click(review);
  expect(within(card).getByText("com.example/service · 1")).toBeVisible();
  expect(screen.getByText(/zero tools/)).toBeVisible();
  expect(paths()).toEqual([...opening, "POST /plugins/registry"]);
  await user.click(screen.getByText("Add to my plugins"));
  expect(await screen.findByText(/Manage connection/)).toBeVisible();
  expect(calls[4]).toMatchObject({ method: "POST", path: "/lukas/mcp", body: { registry: { name: "com.example/service", url: "https://mcp.example.com/", version: "1" } } });
});

it("opens with the photo and video services when the Studio asks for them", async () => {
  vi.stubGlobal("location", Object.assign(new URL("http://localhost/plugins?group=media"), { assign: vi.fn() }));
  show();
  expect(await screen.findByRole("button", { name: "Foto und Video", pressed: true })).toBeVisible();
  expect(await screen.findByRole("button", { name: /^Kling/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Higgsfield/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Notion/ })).toBeNull();
});
