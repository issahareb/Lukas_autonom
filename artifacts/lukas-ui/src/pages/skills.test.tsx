// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Die Skills-Seite: hier entscheidet Anna, was Lukas lernen darf.
 *
 * Teuer wird es, wenn ein Knopf den falschen Status schickt (ein Entwurf mit
 * Warnung waere sofort aktiv statt erst in Probe), wenn Warnungen nicht zu
 * sehen sind, oder wenn ein Import still scheitert.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import Skills from "./skills";

type Ruf = { url: string; init?: RequestInit };

const entwurf = {
  id: 3, name: "seo-check", beschreibung: "Prüft Titel und Meta einer Seite", anleitung: "1. fetch_url\n2. prüfen",
  status: "entwurf", version: 1, nutzungen: 0, herkunft: "import", quelle: { url: "https://example.com/SKILL.md" },
  warnungen: ["schickt etwas an eine feste Adresse"], erfolge: 0, fehlschlaege: 0,
};
const aktiv = {
  id: 4, name: "angebot-website", beschreibung: "Erstellt ein Website-Angebot", anleitung: "Ablauf:\n1. Bedarf\n2. Preis",
  status: "aktiv", version: 2, nutzungen: 5, herkunft: "destilliert", quelle: {}, warnungen: [], erfolge: 4, fehlschlaege: 1,
};

function mitServer(rows: unknown[], antworten: Record<string, { status?: number; body: unknown }> = {}): Ruf[] {
  const rufe: Ruf[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    rufe.push({ url: String(url), init });
    const pfad = String(url).replace(/^.*\/api/, "");
    const a = antworten[pfad] ?? { body: init?.method === "POST" ? {} : rows };
    return Promise.resolve(new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } }));
  });
  return rufe;
}

const zeige = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Skills /></QueryClientProvider>);

describe("Skills", () => {
  it("zeigt Entwürfe mit Herkunft und Warnung und erprobt sie, statt sie sofort freizugeben", async () => {
    const rufe = mitServer([entwurf, aktiv]);
    zeige();
    await screen.findByText("seo-check");
    expect(screen.getByText("importiert")).toBeInTheDocument();
    expect(screen.getByText("schickt etwas an eine feste Adresse")).toBeInTheDocument();
    expect(screen.getByText("aus eigener Arbeit")).toBeInTheDocument();
    expect(screen.getByText("4 von 5 gewerteten Läufen positiv")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Erproben/ }));
    await waitFor(() => expect(rufe.some((r) => r.init?.method === "POST")).toBe(true));
    const post = rufe.find((r) => r.init?.method === "POST")!;
    expect(post.url).toMatch(/\/api\/lukas\/skills\/3\/status$/);
    expect(JSON.parse(String(post.init?.body))).toEqual({ status: "probe" });
  });

  it("zeigt die Anleitung erst auf Klick", async () => {
    mitServer([aktiv]);
    zeige();
    await screen.findByText("angebot-website");
    expect(screen.queryByText(/1\. Bedarf/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Anleitung/ }));
    expect(screen.getByText(/1\. Bedarf/)).toBeInTheDocument();
  });

  it("importiert per Link und meldet einen Fehler sichtbar", async () => {
    const rufe = mitServer([], { "/lukas/skills/import": { status: 400, body: { error: "Die Adresse liefert eine Webseite, keine SKILL.md." } } });
    zeige();
    await screen.findByText("Noch keine Skills");
    await userEvent.type(screen.getByLabelText("SKILL.md-Link oder Inhalt"), "https://github.com/a/b/blob/main/x/SKILL.md");
    await userEvent.click(screen.getByRole("button", { name: /Importieren/ }));
    await screen.findByText("Die Adresse liefert eine Webseite, keine SKILL.md.");
    const post = rufe.find((r) => r.init?.method === "POST")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ url: "https://github.com/a/b/blob/main/x/SKILL.md" });
  });

  it("stößt das Lernen an und fasst das Ergebnis zusammen", async () => {
    mitServer([], { "/lukas/skills/lernen": { body: { laeufe: 12, neu: ["rechnung-pruefen"], befoerdert: [], zurueck: [], schwach: [] } } });
    zeige();
    await userEvent.click(await screen.findByRole("button", { name: /Aus Erledigtem lernen/ }));
    await screen.findByText(/12 Läufe angesehen · neu: rechnung-pruefen/);
  });
});
