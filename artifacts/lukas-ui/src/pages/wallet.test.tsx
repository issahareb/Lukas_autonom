// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewAccountCard } from "@/components/new-account-card";
import { WalletKeys } from "@/components/wallet-keys";
import { dropCode } from "@/lib/wallet";
import Wallet from "./wallet";

const at = "2026-12-20T10:00:00.000Z";
const reddit = { id: 1, art: "anmeldung", titel: "Reddit", domain: "reddit.com", sitzung: "reddit-com", anzeige: "issa", quelle: "lukas", zuletztBenutzt: at, updatedAt: at };
const visa = { id: 2, art: "karte", titel: "Visa", domain: null, sitzung: null, anzeige: "•••• 4242 · 03/40", quelle: "betreiber", zuletztBenutzt: null, updatedAt: at };
type Call = { method: string; path: string; body: Record<string, unknown> | null };
function server(answer: (call: Call) => [number, unknown] | undefined, code = true) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", path: String(url).replace("/api/lukas", ""), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const [status, body] = answer(call) ?? (call.path === "/wallet" && call.method === "GET" ? [200, { bereit: true, code, browser: true, eintraege: [reddit, visa] }] : [200, {}]);
    return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }));
  return calls;
}
beforeEach(dropCode);

describe("wallet", () => {
  it("shows a password only after the code, and never puts the code into storage", async () => {
    const calls = server(call => call.path === "/wallet/1/zeigen" ? call.body!.code === "246810" ? [200, { werte: { BENUTZER: "issa", PASSWORT: "own-secret" } }] : [403, { error: "Der Wallet-Code stimmt nicht." }] : undefined);
    render(<Wallet />);
    await userEvent.click(await screen.findByRole("button", { name: /Reddit/ }));
    expect(document.body.textContent).not.toContain("own-secret"); expect(screen.getByText("••••••••")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Werte anzeigen" }));
    await userEvent.type(screen.getByLabelText("Wallet-Code"), "wrong"); await userEvent.click(screen.getByRole("button", { name: "Entsperren" }));
    expect(await screen.findByText("Der Wallet-Code stimmt nicht.")).toBeInTheDocument(); expect(screen.getByLabelText("Wallet-Code")).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Wallet-Code"), "246810"); await userEvent.click(screen.getByRole("button", { name: "Entsperren" }));
    expect(await screen.findByText("own-secret")).toBeInTheDocument();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/246810|own-secret/);
    expect(calls.filter(call => call.path.includes("zeigen"))).toHaveLength(2);
  });

  it("asks for a new code before the first value appears", async () => {
    const calls = server(call => call.path === "/wallet/code" ? [204, null] : call.path === "/wallet/2/zeigen" ? [200, { werte: { NUMMER: "4242424242424242", INHABER: "Issa Example", ABLAUF: "03/40" } }] : undefined, false);
    render(<Wallet />);
    await userEvent.click(await screen.findByRole("button", { name: /Visa/ })); await userEvent.click(screen.getByRole("button", { name: "Werte anzeigen" }));
    const save = screen.getByRole("button", { name: "Code speichern" });
    await userEvent.type(screen.getByLabelText("Wallet-Code"), "246810"); expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Code wiederholen"), "246811"); await userEvent.click(save); expect(screen.getByText("Die beiden Codes sind verschieden.")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Code wiederholen")); await userEvent.type(screen.getByLabelText("Code wiederholen"), "246810"); await userEvent.click(save);
    expect((await screen.findAllByText("4242 4242 4242 4242")).length).toBeGreaterThan(0);
    expect(calls.find(call => call.path === "/wallet/code")?.body).toEqual({ neu: "246810" });
  });

  it("adds a card, and a sign-in with a generated password", async () => {
    const calls = server(call => call.method === "POST" && call.path === "/wallet" ? [201, visa] : undefined);
    render(<Wallet />);
    await userEvent.click(await screen.findByRole("button", { name: "Hinzufügen" }));
    let form = within(screen.getByRole("dialog"));
    await userEvent.type(form.getByLabelText("Webseite"), "reddit.com"); await userEvent.type(form.getByLabelText("Benutzername oder E-Mail"), "issa");
    await userEvent.click(form.getByRole("button", { name: "Sicheres Passwort erzeugen" })); await userEvent.click(form.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(calls.find(call => call.method === "POST")?.body).toEqual({ art: "anmeldung", domain: "reddit.com", benutzer: "issa", erzeugen: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Hinzufügen" })); form = within(screen.getByRole("dialog"));
    await userEvent.click(form.getByRole("radio", { name: "Zahlungskarte" }));
    expect(form.queryByLabelText(/Prüfziffer/)).toBeNull();
    await userEvent.type(form.getByLabelText("Kartennummer"), "4242424242424242"); await userEvent.type(form.getByLabelText("Name auf der Karte"), "Issa Example"); await userEvent.type(form.getByLabelText("Gültig bis"), "0340");
    await userEvent.click(form.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(calls.filter(call => call.method === "POST")[1]?.body).toEqual({ art: "karte", inhaber: "Issa Example", nummer: "4242 4242 4242 4242", ablauf: "03/40" }));
  });

  it("says so when the wallet cannot be read", async () => {
    server(() => [503, {}]); render(<Wallet />);
    expect(await screen.findByText("Die Wallet konnte nicht geladen werden.")).toBeInTheDocument(); expect(screen.queryByText("Deine Wallet ist leer")).toBeNull();
  });
});

describe("new account in the chat", () => {
  const account = { surface: "lukas-wallet" as const, id: "a", conversationId: 7, titel: "Reddit", domain: "reddit.com", benutzer: "issa", sitzung: "reddit-com" };
  it("stores the own password in the wallet and tells Lukas only that it is there", async () => {
    const calls = server(() => [201, reddit]), done = vi.fn().mockResolvedValue(true);
    render(<NewAccountCard konto={account} busy={false} onFertig={done} />);
    expect(screen.getByRole("button", { name: "Mein Passwort verwenden" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Dein Passwort"), "own-secret"); await userEvent.click(screen.getByRole("button", { name: "Mein Passwort verwenden" }));
    await waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith());
    expect(calls[0].body).toEqual({ art: "anmeldung", titel: "Reddit", domain: "reddit.com", benutzer: "issa", sitzung: "reddit-com", vonLukas: true, passwort: "own-secret" });
    expect(document.body.innerHTML).not.toContain("own-secret");
  });
  it("lets Lukas choose, and carries on when the entry is already there", async () => {
    let first = true; const done = vi.fn().mockResolvedValue(true);
    const calls = server(() => first ? (first = false, [409, { error: "Für diese Anmeldung gibt es schon einen Eintrag." }]) : [201, reddit]);
    render(<NewAccountCard konto={account} busy={false} onFertig={done} />);
    await userEvent.click(screen.getByRole("button", { name: /Lukas ein sicheres wählen lassen/ }));
    expect(calls[0].body).toMatchObject({ erzeugen: true }); expect(done).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Weiter" })); expect(done).toHaveBeenCalledOnce();
  });
});

it("offers passwords for a password field on their own website only", async () => {
  server(() => undefined);
  const insert = vi.fn(), view = render(<WalletKeys seite="reddit.com" geheim onEinsetzen={insert} onZu={() => {}} />);
  await userEvent.click(await screen.findByRole("button", { name: "Passwort" }));
  await userEvent.type(screen.getByLabelText("Wallet-Code"), "246810"); await userEvent.click(screen.getByRole("button", { name: "Entsperren" }));
  await waitFor(() => expect(insert).toHaveBeenCalledWith(1, "PASSWORT", "246810"));
  view.unmount(); render(<WalletKeys seite="evil.example" geheim onEinsetzen={insert} onZu={() => {}} />);
  await screen.findByText(/evil\.example/); expect(screen.queryByText("Visa")).toBeNull(); expect(screen.queryByRole("button", { name: "Passwort" })).toBeNull();
});
