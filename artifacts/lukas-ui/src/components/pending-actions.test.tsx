// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The block at the top of the front page, and it has a single purpose: that Anna SEE something
 * without looking for it, and can do it in place, and a single overview that only counts and prompts
 * you to click on it becomes the counter that's on 3 for weeks. So the test checks not only whether
 * something is there, but also whether the handles really arrive from here — with the right ID and
 * the right verb. A permit from the start page is just as binding as one from the approval tab.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { NeedsAttention } from "./pending-actions";

type Call = { url: string; init?: RequestInit };

const approval = {
  id: 42,
  tool: "email_send",
  riskTier: "R2",
  argumentsPreview: 'an: "kunde@example.com"\nbetreff: "Angebot"',
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
};

const notice = {
  id: 7,
  betreff: "Zugang zum Kundenpostfach fehlt",
  text: "Ich komme an die Mails nicht ran.",
  dringend: false,
  createdAt: new Date().toISOString(),
};

const leer = { meldungen: [], freigaben: [], gesamt: { meldungen: 0, freigaben: 0 } };

function withAnswer(dataValue: unknown): Call[] {
  const callsValue: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    callsValue.push({ url: String(url), init });
    const body = init?.method === "POST" ? (url.endsWith("/read") ? { ok: true } : {}) : dataValue;
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });
  return callsValue;
}

describe("Waiting for you", () => {
  it.each(["mcp_call","email_send","send_sms","firmenwissen_speichern"])("Limits %s to the displayed action", async (tool) => {
    withAnswer({ meldungen: [], freigaben: [{ ...approval, tool }], gesamt: { meldungen: 0, freigaben: 1 } });
    render(<NeedsAttention />);
    await screen.findByText(tool);
    expect(screen.queryByRole("button", { name: /Für diese Sitzung immer erlauben/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Einmal erlauben" })).toBeInTheDocument();
  });
  it("Shows notification and approval with what matters", async () => {
    withAnswer({
      meldungen: [notice],
      freigaben: [approval],
      gesamt: { meldungen: 1, freigaben: 1 },
    });
    render(<NeedsAttention />);

    expect(await screen.findByText("Zugang zum Kundenpostfach fehlt")).toBeInTheDocument();
    expect(screen.getByText("email_send")).toBeInTheDocument();
    // The word, not the code: in the surface is "delicate" instead of "R2".
    expect(screen.getByText("heikel")).toBeInTheDocument();
    /*
     * You release what you see — the toolname alone is a signature on a blank sheet.
     */
    expect(screen.getByText(/kunde@example\.com/)).toBeInTheDocument();
  });

  it("Allows directly from the homepage — correct ID, correct verb", async () => {
    const callsValue = withAnswer({ meldungen: [], freigaben: [approval], gesamt: { meldungen: 0, freigaben: 1 } });
    render(<NeedsAttention />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: "Einmal erlauben" }));

    await waitFor(() => {
      const post = callsValue.find((r) => r.init?.method === "POST");
      expect(post?.url).toBe("/api/lukas/approvals/42/allow");
    });
  });

  it("Rejects with Deny, not with Allow", async () => {
    const callsValue = withAnswer({ meldungen: [], freigaben: [approval], gesamt: { meldungen: 0, freigaben: 1 } });
    render(<NeedsAttention />);
    await screen.findByText("email_send");

    await userEvent.click(screen.getByRole("button", { name: /Ablehnen/ }));

    await waitFor(() => {
      const post = callsValue.find((r) => r.init?.method === "POST");
      expect(post?.url).toBe("/api/lukas/approvals/42/deny");
    });
    expect(callsValue.every((r) => !r.url.includes("/allow"))).toBe(true);
  });

  /*
   * "For the task" is the decision that Anna usually means: he has given a task, does not allow a
   * single call. It leads to a OTHER route — if it is lost, he clicks on it six times more, without
   * any error appearing anywhere.
   */
  it("offers the existing task route for a named, scoped tool", async () => {
    const tool = "mcp__office__preview";
    const callsValue = withAnswer({ meldungen: [], freigaben: [{ ...approval, tool }], gesamt: { meldungen: 0, freigaben: 1 } });
    render(<NeedsAttention />);
    await screen.findByText(tool);

    await userEvent.click(screen.getByRole("button", { name: /Für diese Sitzung immer erlauben/ }));

    await waitFor(() => {
      const post = callsValue.find((r) => r.init?.method === "POST");
      expect(post?.url).toBe("/api/lukas/approvals/42/allow-auftrag");
    });
  });

  /*
   * Money, credentials and irreversibles are all individual decisions — the server refuses anyway,
   * but a button that does nothing is a lie.
   */
  it("does not offer a permit for the whole task at R3", async () => {
    withAnswer({
      meldungen: [],
      freigaben: [{ ...approval, riskTier: "R3" }],
      gesamt: { meldungen: 0, freigaben: 1 },
    });
    render(<NeedsAttention />);
    await screen.findByText("email_send");

    expect(screen.queryByRole("button", { name: /Für diese Sitzung immer erlauben/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Einmal erlauben" })).toBeInTheDocument();
  });

  it("Answers a message on site", async () => {
    const callsValue = withAnswer({ meldungen: [notice], freigaben: [], gesamt: { meldungen: 1, freigaben: 0 } });
    render(<NeedsAttention />);
    await screen.findByText("Zugang zum Kundenpostfach fehlt");

    const field = screen.getByLabelText(/Antwort auf Zugang zum Kundenpostfach/);
    await userEvent.type(field, "Liegt im Passwortmanager.");
    await userEvent.click(screen.getByRole("button", { name: /Antworten/ }));

    await waitFor(() => {
      const post = callsValue.find((r) => r.init?.method === "POST");
      expect(post?.url).toBe("/api/lukas/meldungen/7/antwort");
      expect(JSON.parse(String(post?.init?.body))).toEqual({
        antwort: "Liegt im Passwortmanager.",
      });
    });
    await waitFor(() => expect(field).toHaveValue(""));
  });

  it("Don't send an empty answer", async () => {
    const callsValue = withAnswer({ meldungen: [notice], freigaben: [], gesamt: { meldungen: 1, freigaben: 0 } });
    render(<NeedsAttention />);
    await screen.findByText("Zugang zum Kundenpostfach fehlt");

    expect(screen.getByRole("button", { name: /Antworten/ })).toBeDisabled();
    expect(callsValue.some((r) => r.init?.method === "POST")).toBe(false);
  });

  /*
   * Without that sentence, the home page will be broken when nothing is pending — and then you won't
   * believe it when something is up.
   */
  it("Say it when nothing is open", async () => {
    withAnswer(leer);
    render(<NeedsAttention />);
    expect(await screen.findByText(/Nichts offen/)).toBeInTheDocument();
  });

  it("Honestly tells how much is not shown", async () => {
    withAnswer({
      meldungen: [notice],
      freigaben: [approval],
      gesamt: { meldungen: 4, freigaben: 9 },
    });
    render(<NeedsAttention />);

    await screen.findByText("email_send");
    expect(screen.getByText(/und 8 weitere/)).toBeInTheDocument();
    expect(screen.getByText(/und 3 weitere/)).toBeInTheDocument();
  });

  it("Makes urgent things visible without color", async () => {
    withAnswer({
      meldungen: [{ ...notice, dringend: true }],
      freigaben: [],
      gesamt: { meldungen: 1, freigaben: 0 },
    });
    render(<NeedsAttention />);
    expect(await screen.findByLabelText("dringend")).toBeInTheDocument();
  });

  it("Take the token with you", async () => {
    localStorage.setItem("lukas_token", "geheim-123");
    const callsValue = withAnswer(leer);
    render(<NeedsAttention />);
    await screen.findByText(/Nichts offen/);

    expect(callsValue[0].url).toBe("/api/lukas/wartet");
    expect((callsValue[0].init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer geheim-123",
    );
  });
});

describe("home inbox integrity", () => {
  const data = { meldungen: [notice], freigaben: [approval], gesamt: { meldungen: 1, freigaben: 1 } };
  it("only confirms an empty compact inbox after a complete response", async () => {
    const onCount = vi.fn();
    withAnswer(leer);
    render(<NeedsAttention kompakt onCount={onCount} />);
    expect(screen.queryByText(/Alles erledigt/)).toBeNull();
    expect(await screen.findByText(/Alles erledigt/)).toBeInTheDocument();
    expect(onCount).toHaveBeenLastCalledWith(0);
  });

  it.each([
    { meldungen: [], freigaben: [] },
    { ...leer, gesamt: { meldungen: 0, freigaben: 3 } },
    { ...leer, gesamt: { meldungen: -1, freigaben: 1 } },
    { ...leer, gesamt: { meldungen: 0, freigaben: "0" } },
    { ...leer, freigaben: [approval] },
    { ...data, meldungen: [null] },
    { ...data, freigaben: [{ ...approval, id: -1 }] },
    { ...data, meldungen: [{ ...notice, createdAt: "not a date" }] },
    { ...data, freigaben: [approval, approval], gesamt: { meldungen: 1, freigaben: 2 } },
  ])("rejects incomplete or contradictory counts on the dashboard", async (response) => {
    const onCount = vi.fn();
    withAnswer(response);
    render(<NeedsAttention kompakt onCount={onCount} />);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText(/Alles erledigt/)).toBeNull();
    expect(onCount).not.toHaveBeenCalledWith(0);
  });

  it("counts the whole compact queue even when only a sample is shown", async () => {
    const onCount = vi.fn();
    withAnswer({ ...data, gesamt: { meldungen: 3, freigaben: 4 } });
    render(<NeedsAttention kompakt onCount={onCount} />);
    await screen.findByText(notice.betreff);
    expect(onCount).toHaveBeenLastCalledWith(7);
    expect(screen.queryByText(/Alles erledigt/)).toBeNull();
  });

  it.each([["email_send","Allow once","allow"],["mcp__office__preview","Always allow in this session","allow-auftrag"]])("keeps the original message and tool arguments while localizing %s", async (tool,label,path) => {
    const calls = withAnswer({...data,freigaben:[{...approval,tool}]});
    render(<LanguageProvider start="en"><NeedsAttention /></LanguageProvider>);
    expect(await screen.findByText(notice.betreff)).toBeVisible();
    expect(screen.getByText(notice.text)).toBeVisible();
    expect(screen.getByText(/kunde@example\.com/)).toHaveTextContent("Angebot");
    if (path === "allow-auftrag") expect(screen.getByText(/Holds for this kind of action/)).toBeVisible();
    else expect(screen.queryByText(/Holds for this kind of action/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: label }));
    expect(calls.filter(r => r.init?.method === "POST").map(r => r.url)).toEqual(["/api/lukas/approvals/42/" + path]);
  });

  it.each(["HTTP", "network"])("retains a reply after a failed %s request", async mode => {
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json(data);
      if (mode === "network") throw new Error("transport details");
      return new Response("", { status: 409 });
    });
    render(<LanguageProvider start="en"><NeedsAttention /></LanguageProvider>);
    const box = await screen.findByRole("textbox", { name: `Reply to ${notice.betreff}` });
    await userEvent.type(box, "Save my draft");
    await userEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your draft is still here");
    expect(box).toHaveValue("Save my draft");
    expect(screen.queryByText("transport details")).not.toBeInTheDocument();
  });

  it("preserves edits made while a successful reply is in flight", async () => {
    let finish!: (response: Response) => void;
    const slow = new Promise<Response>(resolve => { finish = resolve; });
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => init?.method === "POST" ? slow : Response.json(data));
    render(<LanguageProvider start="en"><NeedsAttention /></LanguageProvider>);
    const box = await screen.findByRole("textbox");
    await userEvent.type(box, "One");
    const button = screen.getByRole("button", { name: "Reply" });
    await userEvent.click(button);
    expect(button).toBeDisabled();
    await userEvent.type(box, " more");
    finish(Response.json({}));
    await waitFor(() => expect(button).toBeEnabled());
    expect(box).toHaveValue("One more");
  });

  it("reports an unconfirmed decision instead of implying it succeeded", async () => {
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) =>
      init?.method === "POST" ? new Response("", { status: 404 }) : Response.json(data));
    render(<LanguageProvider start="en"><NeedsAttention /></LanguageProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Deny" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Decision unconfirmed");
  });

  it("does not present a malformed response as an empty queue", async () => {
    withAnswer({ error: "bad response" });
    render(<LanguageProvider start="en"><NeedsAttention /></LanguageProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the current status");
    expect(screen.queryByText(/Nothing pending/)).not.toBeInTheDocument();
  });
});

it("opens the linked SMS and reads an alert without an operator answer", async () => {
  const alert = { ...notice, betreff:"SMS #88", dringend:true, smsId:88, text:"Please check the status." };
  const calls = withAnswer({ ...leer, meldungen:[alert], gesamt:{meldungen:1,freigaben:0} });
  render(<NeedsAttention />);
  expect(await screen.findByRole("link",{name:"SMS prüfen"})).toHaveAttribute("href","/telefon?sms=88");
  expect(screen.queryByRole("textbox")).toBeNull();
  await userEvent.click(screen.getByRole("button",{name:"Als gelesen markieren"}));
  const post = calls.find(call=>call.init?.method==="POST");
  expect(post?.url).toMatch(/meldungen\/7\/read$/);
  expect(post?.init?.body).toBeUndefined();
});

it.each([
  ["Tagesbericht 17.12.2026", "Tagesbericht für 17.12.2026\n\nErzeugt aus der Datenbank, ohne Modell. Details im Dashboard."],
  ["Daily report 2026-12-17", "Daily report for 2026-12-17\n\nGenerated from database records without a model call. See the dashboard for details."],
])("acknowledges %s without submitting a reply", async (betreff, text) => {
  const report = { ...notice, betreff, text };
  const calls = withAnswer({ ...leer, meldungen:[report], gesamt:{meldungen:1,freigaben:0} });
  render(<NeedsAttention />);
  await userEvent.click(await screen.findByRole("button",{name:"Als gelesen markieren"}));
  expect(screen.queryByRole("textbox")).toBeNull();
  const post = calls.find(call=>call.init?.method==="POST");
  expect(post?.url).toMatch(/meldungen\/7\/read$/);
  expect(post?.init?.body).toBeUndefined();
});

it.each([{}, { ok: false }, { ok: "true" }])("leaves an SMS alert visible after an unconfirmed read %o", async (body) => {
  const item = { ...notice, betreff: "SMS #88", dringend: true, smsId: 88, text: "Check the SMS." };
  const current = { ...leer, meldungen: [item], gesamt: { meldungen: 1, freigaben: 0 } };
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? Response.json(body) : Response.json(current));
  render(<NeedsAttention />);
  await userEvent.click(await screen.findByRole("button", { name: "Als gelesen markieren" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Bericht konnte nicht als gelesen markiert werden.");
  expect(screen.getByRole("link", { name: "SMS prüfen" })).toHaveAttribute("href", "/telefon?sms=88");
  expect(screen.getByRole("button", { name: "Als gelesen markieren" })).toBeEnabled();
});
