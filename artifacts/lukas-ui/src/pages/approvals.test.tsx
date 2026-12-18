// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Die Freigabe-Seite.
 *
 * Von allen Oberflaechen hier ist das die, bei der ein Fehler nicht nur haesslich
 * ist. Wer "Erlauben" drueckt, autorisiert eine Aktion, die Lukas sonst nicht
 * ausfuehren darf — eine Mail an einen Kunden, ein Befehl auf dem Droplet. Geht
 * dabei die falsche ID raus oder das falsche Verb, hat Anna etwas freigegeben,
 * das er nie gesehen hat, und haelt gleichzeitig etwas fuer erledigt, das noch
 * offen ist.
 *
 * Deshalb pruefen die Tests hier nicht, ob es huebsch aussieht, sondern was
 * tatsaechlich ueber die Leitung geht.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SprachProvider } from "@/lib/i18n";
import Approvals from "./approvals";

type Ruf = { url: string; init?: RequestInit };

function mitFreigaben(rows: unknown[]): Ruf[] {
  const rufe: Ruf[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    rufe.push({ url: String(url), init });
    // Entscheidungen antworten leer; die Liste antwortet mit den Zeilen.
    const body = String(url).includes("/allow") || String(url).includes("/deny") ? {} : rows;
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });
  return rufe;
}

const offen = {
  id: 42,
  conversationId: 1,
  tool: "email_send",
  riskTier: "R3",
  argumentsPreview: 'an: "kunde@example.com"\nbetreff: "Angebot"',
  status: "pending" as const,
  createdAt: new Date().toISOString(),
  decidedAt: null,
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  expired: false,
};

describe("Freigaben", () => {
  it("bietet für mcp_call nur eine Einzelentscheidung an", async () => {
    mitFreigaben([{ ...offen, tool: "mcp_call", riskTier: "R2" }]);
    render(<Approvals />);
    await screen.findByText("mcp_call");
    expect(screen.queryByRole("button", { name: /Für die Aufgabe/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Erlauben/ })).toBeInTheDocument();
  });
  it("zeigt die offene Freigabe mit Werkzeug, Stufe und den echten Argumenten", async () => {
    mitFreigaben([offen]);
    render(<Approvals />);

    expect(await screen.findByText("email_send")).toBeInTheDocument();
    /*
     * Geprueft wird das WORT, nicht der Code: in der Oberflaeche steht jetzt
     * "riskant" statt "R3". Wer eine Freigabe erteilt, soll lesen koennen,
     * worauf er sich einlaesst, ohne eine Stufentabelle im Kopf zu haben.
     */
    expect(screen.getByText("riskant")).toBeInTheDocument();
    /*
     * Die Argumente muessen SICHTBAR sein. Eine Freigabe, bei der man nur den
     * Werkzeugnamen sieht, ist eine Unterschrift auf einem leeren Blatt.
     */
    expect(screen.getByText(/kunde@example\.com/)).toBeInTheDocument();
  });

  it("schickt beim Erlauben die richtige ID an den richtigen Pfad", async () => {
    const rufe = mitFreigaben([offen]);
    render(<Approvals />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: /Erlauben/ }));

    await waitFor(() => {
      const entscheidung = rufe.find((r) => r.init?.method === "POST");
      expect(entscheidung?.url).toBe("/api/lukas/approvals/42/allow");
    });
  });

  it("schickt beim Ablehnen deny, nicht allow", async () => {
    const rufe = mitFreigaben([offen]);
    render(<Approvals />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: /Ablehnen/ }));

    await waitFor(() => {
      const entscheidung = rufe.find((r) => r.init?.method === "POST");
      expect(entscheidung?.url).toBe("/api/lukas/approvals/42/deny");
    });
    expect(rufe.every((r) => !r.url.includes("/allow"))).toBe(true);
  });

  it("nimmt den Token mit — sonst antwortet der Server 401 und nichts passiert", async () => {
    localStorage.setItem("lukas_token", "geheim-123");
    const rufe = mitFreigaben([offen]);
    render(<Approvals />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: /Erlauben/ }));

    await waitFor(() => {
      const entscheidung = rufe.find((r) => r.init?.method === "POST");
      const kopf = entscheidung?.init?.headers as Record<string, string> | undefined;
      expect(kopf?.Authorization).toBe("Bearer geheim-123");
    });
  });

  it("lädt nach der Entscheidung neu, statt einen alten Stand stehen zu lassen", async () => {
    const rufe = mitFreigaben([offen]);
    render(<Approvals />);
    await screen.findByText("email_send");
    const vorher = rufe.filter((r) => r.init?.method !== "POST").length;

    await userEvent.click(screen.getByRole("button", { name: /Erlauben/ }));

    await waitFor(() => {
      expect(rufe.filter((r) => r.init?.method !== "POST").length).toBeGreaterThan(vorher);
    });
  });

  /*
   * Eine abgelaufene Freigabe darf keine Tasten mehr haben.
   *
   * Der Server lehnt sie ohnehin ab. Der Schaden waere nicht technisch,
   * sondern menschlich: Anna klickt "Erlauben", sieht keinen Fehler und geht
   * davon aus, Lukas koenne jetzt weiterarbeiten. Tatsaechlich wartet der
   * weiter — und niemand weiss, worauf.
   */
  it("bietet bei einer abgelaufenen Freigabe keine Tasten mehr an", async () => {
    mitFreigaben([{ ...offen, expired: true }]);
    render(<Approvals />);

    await userEvent.click(await screen.findByRole("button", { name: /Verlauf/ }));
    await screen.findByText("email_send");
    expect(screen.queryByRole("button", { name: /Erlauben/ })).not.toBeInTheDocument();
    expect(screen.getByText("abgelaufen")).toBeInTheDocument();
  });

  it("sagt deutlich, wenn nichts offen ist", async () => {
    mitFreigaben([]);
    render(<Approvals />);
    expect(await screen.findByText(/Nichts offen/)).toBeInTheDocument();
  });

  it("verschweigt einen Ladefehler nicht", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("nope", { status: 500 })));
    render(<Approvals />);
    expect(await screen.findByText(/liessen sich nicht laden/)).toBeInTheDocument();
  });
});

it("filtert Verlauf und Suchtext ohne offene Aktionen versehentlich freizugeben", async () => {
  const rufe = mitFreigaben([offen, { ...offen, id: 43, tool: "file_read", status: "used" }]);
  render(<Approvals />);
  await screen.findByText("email_send");
  expect(screen.queryByText("file_read")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Verlauf/ }));
  expect(screen.getByText("file_read")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Erlauben/ })).not.toBeInTheDocument();
  await userEvent.type(screen.getByRole("searchbox"), "unbekannt");
  expect(screen.getByText("Keine passenden Freigaben")).toBeInTheDocument();
  expect(rufe.some(r => r.init?.method === "POST")).toBe(false);
});

it("zeigt eine abgelehnte Serverantwort statt eine erfolgreiche Entscheidung vorzutäuschen", async () => {
  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => Promise.resolve(new Response(
    JSON.stringify(init?.method === "POST" ? { error: "expired" } : [offen]),
    { status: init?.method === "POST" ? 409 : 200, headers: { "content-type": "application/json" } },
  )));
  render(<Approvals />);
  await screen.findByText("email_send");
  await userEvent.click(screen.getByRole("button", { name: /Erlauben/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Entscheidung nicht gespeichert");
  expect(screen.getByText("email_send")).toBeInTheDocument();
});

describe("English approval controls", () => {
  it.each([
    ["Allow once", "allow"],
    ["Allow for this task", "allow-auftrag"],
    ["Deny", "deny"],
  ])("preserves the action and payload for %s", async (label, action) => {
    const calls = mitFreigaben([{ ...offen, riskTier: "R2" }]);
    render(<SprachProvider start="en"><Approvals /></SprachProvider>);
    expect(await screen.findByText("email_send")).toBeInTheDocument();
    expect(screen.getByText("sensitive")).toBeInTheDocument();
    expect(screen.getByText(/kunde@example\.com/)).toHaveTextContent("Angebot");
    await waitFor(() => expect(screen.getByText(/Defaults are up to 30 minutes and 25 calls/)).toBeVisible());
    await userEvent.click(screen.getByRole("button", { name: label }));
    const posts = calls.filter(r => r.init?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(`/api/lukas/approvals/42/${action}`);
    expect(posts[0].init?.body).toBeUndefined();
  });

  it.each([
    ["email_send", "R3", 1],
    ["mcp_call", "R2", 1],
    ["email_send", "R2", null],
    ["other_tool", "unknown", 1],
  ])("does not offer task-wide approval for %s, %s, conversation %s", async (tool, riskTier, conversationId) => {
    const calls = mitFreigaben([{ ...offen, riskTier, tool, conversationId }]);
    render(<SprachProvider start="en"><Approvals /></SprachProvider>);
    expect(await screen.findByText(String(tool))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Allow once" })).toBeVisible());
    expect(screen.queryByRole("button", { name: "Allow for this task" })).not.toBeInTheDocument();
    if (riskTier === "R3") expect(screen.getByText("high risk")).toBeInTheDocument();
    expect(calls.some(r => r.init?.method === "POST")).toBe(false);
  });

  it("keeps the newest server response when an earlier refresh arrives late", async () => {
    let finish!: (response: Response) => void;
    const slow = new Promise<Response>(resolve => { finish = resolve; });
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(slow).mockResolvedValueOnce(Response.json([])));
    render(<SprachProvider start="en"><Approvals /></SprachProvider>);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Nothing pending")).toBeVisible();
    const response = Response.json([offen]);
    finish(response);
    await waitFor(() => expect(response.bodyUsed).toBe(true));
    expect(screen.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument();
    expect(screen.getByText("Nothing pending")).toBeVisible();
  });
});
