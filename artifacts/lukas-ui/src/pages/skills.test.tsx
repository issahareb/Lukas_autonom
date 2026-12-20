// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The skills side: Anna decides what Lukas is allowed to learn. It becomes more expensive when a
 * button sends the wrong status (a draft with warning would be active immediately instead of in
 * trial), when warnings are not visible, or when an import silently fails.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import Skills from "./skills";

type Call = { url: string; init?: RequestInit };

const draft = {
  id: 3, name: "seo-check", beschreibung: "Prüft Titel und Meta einer Seite", anleitung: "1. fetch_url\n2. prüfen",
  status: "entwurf", version: 1, nutzungen: 0, herkunft: "import", quelle: { url: "https://example.com/SKILL.md" },
  warnungen: ["schickt etwas an eine feste Adresse"], erfolge: 0, fehlschlaege: 0,
};
const active = {
  id: 4, name: "angebot-website", beschreibung: "Erstellt ein Website-Angebot", anleitung: "Ablauf:\n1. Bedarf\n2. Preis",
  status: "aktiv", version: 2, nutzungen: 5, herkunft: "destilliert", quelle: {}, warnungen: [], erfolge: 4, fehlschlaege: 1,
};

function withServer(rows: unknown[], answers: Record<string, { status?: number; body: unknown }> = {}): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const path = String(url).replace(/^.*\/api/, "");
    const a = answers[path] ?? { body: init?.method === "POST" ? {} : rows };
    return Promise.resolve(new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } }));
  });
  return calls;
}

const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Skills /></QueryClientProvider>);

describe("Skills", () => {
  it("keeps self-learned candidates out of the direct approval flow",async()=>{
    withServer([{...draft,herkunft:"destilliert",warnungen:[]}]);
    show();
    await screen.findByText("seo-check");
    expect(screen.queryByRole("button",{name:/direkt freigeben/i})).not.toBeInTheDocument();
    expect(screen.getByText(/isoliert geprüft/i)).toBeInTheDocument();
  });

  it("requests one atomic restore for the displayed active revision",async()=>{
    const calls=withServer([{...active,quelle:{release:{previousId:3,evaluation:"shadow-v1"}}}]);
    show();
    await screen.findByText("angebot-website");
    await userEvent.click(screen.getByRole("button",{name:"Vorherige Version wiederherstellen"}));
    const sent=calls.filter(r=>r.init?.method==="POST");
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toMatch(/skills\/4\/status$/);
    expect(JSON.parse(String(sent[0].init?.body))).toEqual({status:"archiviert",restorePrevious:true});
  });

  it("Shows designs with origin and warning and tests them instead of releasing them immediately", async () => {
    const calls = withServer([draft, active]);
    show();
    await screen.findByText("seo-check");
    expect(screen.getByText("importiert")).toBeInTheDocument();
    expect(screen.getByText("schickt etwas an eine feste Adresse")).toBeInTheDocument();
    expect(screen.getByText("aus eigener Arbeit")).toBeInTheDocument();
    expect(screen.getByText("4 von 5 gewerteten Läufen positiv")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Erproben/ }));
    await waitFor(() => expect(calls.some((r) => r.init?.method === "POST")).toBe(true));
    const post = calls.find((r) => r.init?.method === "POST")!;
    expect(post.url).toMatch(/\/api\/lukas\/skills\/3\/status$/);
    expect(JSON.parse(String(post.init?.body))).toEqual({ status: "probe" });
  });

  it("Shows the instructions only on click", async () => {
    withServer([active]);
    show();
    await screen.findByText("angebot-website");
    expect(screen.queryByText(/1\. Bedarf/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Anleitung/ }));
    expect(screen.getByText(/1\. Bedarf/)).toBeInTheDocument();
  });

  it("imported by link and reports an error visibly", async () => {
    const calls = withServer([], { "/lukas/skills/import": { status: 400, body: { error: "Die Adresse liefert eine Webseite, keine SKILL.md." } } });
    show();
    await screen.findByText("Noch keine Skills");
    await userEvent.type(screen.getByLabelText("SKILL.md-Link oder Inhalt"), "https://github.com/a/b/blob/main/x/SKILL.md");
    await userEvent.click(screen.getByRole("button", { name: /Importieren/ }));
    await screen.findByText("Die Adresse liefert eine Webseite, keine SKILL.md.");
    const post = calls.find((r) => r.init?.method === "POST")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ url: "https://github.com/a/b/blob/main/x/SKILL.md" });
  });

  it("triggers learning and summarizes the result", async () => {
    withServer([], { "/lukas/skills/lernen": { body: { laeufe: 12, neu: ["rechnung-pruefen"], befoerdert: [], zurueck: [], schwach: [] } } });
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Aus Erledigtem lernen/ }));
    await screen.findByText(/12 Läufe angesehen · neu: rechnung-pruefen/);
  });
});
