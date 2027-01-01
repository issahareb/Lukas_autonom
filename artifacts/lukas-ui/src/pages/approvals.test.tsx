// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The approval page. Of all the surfaces here, this is the one where a mistake is not just ugly. If
 * you print "Allow," you authorize an action that Lukas is not allowed to do otherwise — a mail to a
 * customer, a command on the droplet. If the wrong ID or the wrong verb goes out, Anna has released
 * something he has never seen and at the same time considers something that is still open.
 * Therefore, the tests here do not check whether it looks pretty, but what actually goes over the
 * line.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import Approvals from "./approvals";

type Call = { url: string; init?: RequestInit };

function withApprovals(rows: unknown[]): Call[] {
  const callsValue: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    callsValue.push({ url: String(url), init });
    // Decisions answer blank; the list responds with the lines.
    const body = String(url).includes("/allow") || String(url).includes("/deny") ? {} : rows;
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });
  return callsValue;
}

const pending = {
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
  it("offers only one individual decision for mcp_call", async () => {
    withApprovals([{ ...pending, tool: "mcp_call", riskTier: "R2" }]);
    render(<Approvals />);
    await screen.findByText("mcp_call");
    expect(screen.queryByRole("button", { name: /Für diese Sitzung immer erlauben/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Einmal erlauben" })).toBeInTheDocument();
  });
  it("shows open approval with tool, stage and the real arguments", async () => {
    withApprovals([pending]);
    render(<Approvals />);

    expect(await screen.findByText("email_send")).toBeInTheDocument();
    /*
     * The WORD is checked, not the code: the surface now says "risky" instead of "R3".
     */
    expect(screen.getByText("riskant")).toBeInTheDocument();
    /*
     * The arguments must be VISIBLE. An approval where you only see the tool name is a signature on
     * a blank sheet.
     */
    expect(screen.getByText(/kunde@example\.com/)).toBeInTheDocument();
  });

  it("Sends the correct ID to the right path when you allow", async () => {
    const callsValue = withApprovals([pending]);
    render(<Approvals />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: "Einmal erlauben" }));

    await waitFor(() => {
      const decision = callsValue.find((r) => r.init?.method === "POST");
      expect(decision?.url).toBe("/api/lukas/approvals/42/allow");
    });
  });

  it("Sends deny when rejecting, not allow", async () => {
    const callsValue = withApprovals([pending]);
    render(<Approvals />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: /Ablehnen/ }));

    await waitFor(() => {
      const decision = callsValue.find((r) => r.init?.method === "POST");
      expect(decision?.url).toBe("/api/lukas/approvals/42/deny");
    });
    expect(callsValue.every((r) => !r.url.includes("/allow"))).toBe(true);
  });

  it("takes the token with you – otherwise the server 401 will respond and nothing will happen", async () => {
    localStorage.setItem("lukas_token", "geheim-123");
    const callsValue = withApprovals([pending]);
    render(<Approvals />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: "Einmal erlauben" }));

    await waitFor(() => {
      const decision = callsValue.find((r) => r.init?.method === "POST");
      const header = decision?.init?.headers as Record<string, string> | undefined;
      expect(header?.Authorization).toBe("Bearer geheim-123");
    });
  });

  it("Reload after the decision instead of leaving an old stand", async () => {
    const callsValue = withApprovals([pending]);
    render(<Approvals />);
    await screen.findByText("email_send");
    const before = callsValue.filter((r) => r.init?.method !== "POST").length;

    await userEvent.click(screen.getByRole("button", { name: "Einmal erlauben" }));

    await waitFor(() => {
      expect(callsValue.filter((r) => r.init?.method !== "POST").length).toBeGreaterThan(before);
    });
  });

  /*
   * The server refuses it anyway. The damage would not be technical, but human: Anna clicks "Allow",
   * sees no error and assumes that Lukas can now continue working. In fact, he is still waiting –
   * and no one knows what.
   */
  it("does not offer any more buttons in the event of an expired approval", async () => {
    withApprovals([{ ...pending, expired: true }]);
    render(<Approvals />);

    await userEvent.click(await screen.findByRole("button", { name: /Verlauf/ }));
    await screen.findByText("email_send");
    expect(screen.queryByRole("button", { name: "Einmal erlauben" })).not.toBeInTheDocument();
    expect(screen.getByText("abgelaufen")).toBeInTheDocument();
  });

  it("Says clearly when nothing is open", async () => {
    withApprovals([]);
    render(<Approvals />);
    expect(await screen.findByText(/Nichts offen/)).toBeInTheDocument();
  });

  it("Do not conceal a charge error", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("nope", { status: 500 })));
    render(<Approvals />);
    expect(await screen.findByText(/liessen sich nicht laden/)).toBeInTheDocument();
  });
});

it("Filters history and search text without unintentionally releasing open actions", async () => {
  const callsValue = withApprovals([pending, { ...pending, id: 43, tool: "file_read", status: "used" }]);
  render(<Approvals />);
  await screen.findByText("email_send");
  expect(screen.queryByText("file_read")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Verlauf/ }));
  expect(screen.getByText("file_read")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Einmal erlauben" })).not.toBeInTheDocument();
  await userEvent.type(screen.getByRole("searchbox"), "unbekannt");
  expect(screen.getByText("Keine passenden Freigaben")).toBeInTheDocument();
  expect(callsValue.some(r => r.init?.method === "POST")).toBe(false);
});

it("Shows a rejected server response instead of faking a successful decision", async () => {
  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => Promise.resolve(new Response(
    JSON.stringify(init?.method === "POST" ? { error: "expired" } : [pending]),
    { status: init?.method === "POST" ? 409 : 200, headers: { "content-type": "application/json" } },
  )));
  render(<Approvals />);
  await screen.findByText("email_send");
  await userEvent.click(screen.getByRole("button", { name: "Einmal erlauben" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Entscheidung nicht gespeichert");
  expect(screen.getByText("email_send")).toBeInTheDocument();
});

describe("English approval controls", () => {
  it.each([
    ["Allow once", "allow"],
    ["Always allow in this session", "allow-auftrag"],
    ["Deny", "deny"],
  ])("preserves the action and payload for %s", async (label, action) => {
    const tool = "mcp__office__preview";
    const calls = withApprovals([{ ...pending, tool, riskTier: "R2" }]);
    render(<LanguageProvider start="en"><Approvals /></LanguageProvider>);
    expect(await screen.findByText(tool)).toBeInTheDocument();
    expect(screen.getByText("sensitive")).toBeInTheDocument();
    expect(screen.getByText(/kunde@example\.com/)).toHaveTextContent("Angebot");
    await waitFor(() => expect(screen.getByText(/Holds for this kind of action/)).toBeVisible());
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
    ["email_send", "R2", 1],
    ["send_sms", "R2", 1],
    ["firmenwissen_speichern", "R2", 1],
    ["other_tool", "unknown", 1],
  ])("does not offer task-wide approval for %s, %s, conversation %s", async (tool, riskTier, conversationId) => {
    const calls = withApprovals([{ ...pending, riskTier, tool, conversationId }]);
    render(<LanguageProvider start="en"><Approvals /></LanguageProvider>);
    expect(await screen.findByText(String(tool))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Allow once" })).toBeVisible());
    expect(screen.queryByRole("button", { name: "Always allow in this session" })).not.toBeInTheDocument();
    if (riskTier === "R3") expect(screen.getByText("high risk")).toBeInTheDocument();
    expect(calls.some(r => r.init?.method === "POST")).toBe(false);
  });

  it("keeps the newest server response when an earlier refresh arrives late", async () => {
    let finish!: (response: Response) => void;
    const slow = new Promise<Response>(resolve => { finish = resolve; });
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(slow).mockResolvedValueOnce(Response.json([])));
    render(<LanguageProvider start="en"><Approvals /></LanguageProvider>);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Nothing pending")).toBeVisible();
    const response = Response.json([pending]);
    finish(response);
    await waitFor(() => expect(response.bodyUsed).toBe(true));
    expect(screen.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument();
    expect(screen.getByText("Nothing pending")).toBeVisible();
  });
});

it("previews only visible pending requests without a decision, save or network write", async () => {
  const internal = {...pending,riskTier:"R2",argumentsPreview:"An:      admin@example.org\nBetreff: Update\n\nReady"};
  const calls = withApprovals([internal,{...internal,id:43,expired:true},{...internal,id:44,status:"used"}]);
  render(<Approvals />);
  await userEvent.click(await screen.findByText("Freigaberegeln testen"));
  const domain = screen.getByLabelText("Exakte E-Mail-Domain");
  await userEvent.type(domain,"example.org");
  expect(screen.getByText("#42")).toHaveAttribute("href","#review-42");
  expect(screen.queryByText("#43")).toBeNull();
  expect(screen.queryByText("#44")).toBeNull();
  await userEvent.clear(domain);
  expect(screen.queryByText("#42")).toBeNull();
  expect(calls.every(r => !r.init?.method || r.init.method === "GET")).toBe(true);
});
