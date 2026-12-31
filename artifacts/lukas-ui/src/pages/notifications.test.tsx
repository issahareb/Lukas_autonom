// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * It's the only back channel from Anna to Lukas when he's working alone: Lukas asks, stops, and the
 * answer here is why he keeps going. If she gets the wrong ID or does not get out at all, he
 * continues to wait – without anyone noticing what. Two things that break easily and are both
 * expensive: an empty reply, which is sent anyway (the message is then considered to be completed
 * without anything being answered), and a draft, which stops after sending (it goes out a second
 * time at the next click).
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Notifications from "./notifications";
import { LanguageProvider } from "@/lib/i18n";

type Call = { url: string; init?: RequestInit };

function withNotifications(rows: unknown[]): Call[] {
  const callsValue: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    callsValue.push({ url: String(url), init });
    const body = init?.method === "POST" ? (url.endsWith("/read") ? { ok: true } : {}) : rows;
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
  id: 7,
  betreff: "Zugang zum Kundenpostfach fehlt",
  text: "Ich komme an die Mails nicht ran und kann das Angebot nicht nachfassen.",
  dringend: false,
  status: "offen" as const,
  antwort: null,
  createdAt: new Date().toISOString(),
  erledigtAt: null,
};

describe("Meldungen", () => {
  it("keeps old messages open and requires an explicit confirmation of timeliness", async () => {
    const callsValue = withNotifications([{ ...pending, veraltet: true }]);
    render(<Notifications />);
    await screen.findByText(/ältere Meldung/);
    expect(screen.queryByText(pending.betreff)).not.toBeInTheDocument();
    expect(screen.getByText("1 offen")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ältere Meldungen prüfen" }));
    expect(screen.getByText(pending.betreff)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Weiterhin aktuell" }));
    expect(callsValue.find(r => r.init?.method === "POST")?.url).toBe("/api/lukas/meldungen/7/bestaetigen");
  });

  it("retains the response draft in the event of a server error", async () => {
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => init?.method === "POST" ? new Response("", {status:503}) : Response.json([pending]));
    render(<Notifications />);
    await screen.findByText(pending.betreff);
    await userEvent.type(screen.getByRole("textbox"), "Mein Entwurf");
    await userEvent.click(screen.getByRole("button", {name:/Antworten/}));
    await screen.findByRole("alert");
    expect(screen.getByRole("textbox")).toHaveValue("Mein Entwurf");
  });

  it("Shows the subject and text of the open message", async () => {
    withNotifications([pending]);
    render(<Notifications />);

    expect(await screen.findByText("Zugang zum Kundenpostfach fehlt")).toBeInTheDocument();
    expect(screen.getByText(/nicht nachfassen/)).toBeInTheDocument();
    expect(screen.getByText("1 offen")).toBeInTheDocument();
  });

  it("sends the answer as JSON to the correct message", async () => {
    const callsValue = withNotifications([pending]);
    render(<Notifications />);
    await screen.findByText("Zugang zum Kundenpostfach fehlt");

    await userEvent.type(screen.getByRole("textbox"), "Zugang liegt im Passwortmanager.");
    await userEvent.click(screen.getByRole("button", { name: /Antworten/ }));

    await waitFor(() => {
      const post = callsValue.find((r) => r.init?.method === "POST");
      expect(post?.url).toBe("/api/lukas/meldungen/7/antwort");
      expect(JSON.parse(String(post?.init?.body))).toEqual({
        antwort: "Zugang liegt im Passwortmanager.",
      });
    });
  });

  /*
   * Without text, NOTHING happens. Otherwise, a miss-click will choke off the message: it is
   * considered finished, Lukas gets an empty answer and continues with it — the question is gone, it
   * is not answered.
   */
  it("Do not send an empty reply", async () => {
    const callsValue = withNotifications([pending]);
    render(<Notifications />);
    await screen.findByText("Zugang zum Kundenpostfach fehlt");

    const taste = screen.getByRole("button", { name: /Antworten/ });
    expect(taste).toBeDisabled();

    await userEvent.type(screen.getByRole("textbox"), "   ");
    expect(taste).toBeDisabled();
    expect(callsValue.some((r) => r.init?.method === "POST")).toBe(false);
  });

  it("Then empty the draft so that it does not go out a second time.", async () => {
    withNotifications([pending]);
    render(<Notifications />);
    await screen.findByText("Zugang zum Kundenpostfach fehlt");

    const field = screen.getByRole("textbox");
    await userEvent.type(field, "Erledigt.");
    await userEvent.click(screen.getByRole("button", { name: /Antworten/ }));

    await waitFor(() => expect(field).toHaveValue(""));
  });

  it("Take the token with you", async () => {
    localStorage.setItem("lukas_token", "geheim-123");
    const callsValue = withNotifications([pending]);
    render(<Notifications />);
    await screen.findByText("Zugang zum Kundenpostfach fehlt");

    await userEvent.type(screen.getByRole("textbox"), "Ja.");
    await userEvent.click(screen.getByRole("button", { name: /Antworten/ }));

    await waitFor(() => {
      const post = callsValue.find((r) => r.init?.method === "POST");
      const header = post?.init?.headers as Record<string, string>;
      expect(header.Authorization).toBe("Bearer geheim-123");
      expect(header["Content-Type"]).toBe("application/json");
    });
  });

  /*
   * Urgent is not just a color — otherwise no one else sees it who perceives colors differently, and
   * no one on an expression.
   */
  it("Makes urgent things visible without color", async () => {
    withNotifications([{ ...pending, dringend: true }]);
    render(<Notifications />);
    expect(await screen.findByLabelText("dringend")).toBeInTheDocument();
  });

  it("shows Anna's response to a completed message", async () => {
    withNotifications([
      {
        ...pending,
        status: "erledigt",
        antwort: "Steht im Passwortmanager unter 'Kunde X'.",
        erledigtAt: new Date().toISOString(),
      },
    ]);
    render(<Notifications />);

    expect(await screen.findByText(/Steht im Passwortmanager/)).toBeInTheDocument();
    expect(screen.getByText("nichts offen")).toBeInTheDocument();
  });

  it("says it if Lukas has never spoken before", async () => {
    withNotifications([]);
    render(<Notifications />);
    expect(await screen.findByText(/hat sich noch nicht gemeldet/)).toBeInTheDocument();
  });
});

it.each([
  ["de", "Zustellung noch offen", "SMS prüfen", "Als gelesen markieren"],
  ["en", "Delivery pending", "Review SMS", "Mark as read"],
] as const)("shows a missing receipt without claiming a failure in %s", async (language, copy, label, acknowledge) => {
  const item = { ...pending, betreff: "SMS #45", dringend: false, smsId: 45, smsStatus: "pending" };
  const calls = withNotifications([item]);
  render(<LanguageProvider start={language}><Notifications /></LanguageProvider>);
  expect(await screen.findByText(copy)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", "/telefon?sms=45");
  expect(screen.queryByText(/Delivery failed|Zustellung fehlgeschlagen/)).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: acknowledge }));
  const writes = calls.filter((c) => c.init?.method === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.url).toMatch(/meldungen\/7\/read$/);
  expect(writes[0]?.init?.body).toBeUndefined();
});

it("keeps an incoming reply separate from approvals and SMS delivery", async () => {
  const item = { ...pending, betreff: "SMS #88", smsId: 88, smsStatus: "incoming", text: "<b>Test</b>" };
  const calls = withNotifications([item]);
  render(<Notifications />);
  expect(await screen.findByText("Eingegangene SMS")).toBeInTheDocument();
  expect(screen.getByText("<b>Test</b>")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "SMS prüfen" })).toHaveAttribute("href", "/telefon?sms=88");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Zustellung prüfen" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Als gelesen markieren" }));
  const writes = calls.filter((c) => c.init?.method === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.url).toMatch(/meldungen\/7\/read$/);
  expect(writes[0]?.init?.body).toBeUndefined();
});

it("opens the linked SMS and reads an alert without an operator answer", async () => {
  const alert = { ...pending, betreff:"SMS #88", dringend:true, smsId:88, text:"Please check the status." };
  const calls = withNotifications([alert]);
  render(<Notifications />);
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
  const report = { ...pending, betreff, text };
  const calls = withNotifications([report]);
  render(<Notifications />);
  await userEvent.click(await screen.findByRole("button",{name:"Als gelesen markieren"}));
  expect(screen.queryByRole("textbox")).toBeNull();
  const post = calls.find(call=>call.init?.method==="POST");
  expect(post?.url).toMatch(/meldungen\/7\/read$/);
  expect(post?.init?.body).toBeUndefined();
});

it.each([{}, { ok: false }, { ok: "true" }])("leaves an SMS alert visible after an unconfirmed read %o", async (body) => {
  const item = { ...pending, betreff: "SMS #88", dringend: true, smsId: 88, text: "Check the SMS." };
  const current = [item];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? Response.json(body) : Response.json(current));
  render(<Notifications />);
  await userEvent.click(await screen.findByRole("button", { name: "Als gelesen markieren" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Bericht konnte nicht als gelesen markiert werden.");
  expect(screen.getByRole("link", { name: "SMS prüfen" })).toHaveAttribute("href", "/telefon?sms=88");
  expect(screen.getByRole("button", { name: "Als gelesen markieren" })).toBeEnabled();
});

describe("daily reports", () => {
  const facts = { toCheck: 0, toSettle: 0, notes: [] as string[], actions: 0, approvals: 0, chats: 0, callsIn: 0, callsOut: 0, requests: 0, modelCalls: 0 };
  const report = (id: number, day: string, own = {}) => ({ ...pending, id, betreff: `Tagesbericht ${day.split("-").reverse().join(".")}`, text: `Langer Text ${id}`, report: { ...facts, day, ...own } });

  it("shows a line per day instead of the texts and never folds away a day with something to look at", async () => {
    withNotifications([
      report(1, "2026-12-20", { toCheck: 2, notes: ["Bitte prüfen", "Und das"] }), report(2, "2026-12-29", { chats: 6, callsIn: 1, callsOut: 1, actions: 4 }),
      report(3, "2026-12-28", { chats: 1, actions: 1 }), report(4, "2026-12-27", { callsIn: 1 }), report(5, "2026-12-26"), report(6, "2026-12-25"),
    ]);
    render(<Notifications />);
    expect(await screen.findByRole("heading", { name: "Tagesberichte" })).toBeInTheDocument();
    const lines = () => screen.getAllByRole("button", { expanded: false }).map(button => button.textContent);
    expect(lines()).toEqual(["Di., 29. Dezember6 Website-Antworten · 2 Anrufe", "Mo., 28. Dezember1 Website-Antwort · 1 Aktion", "So., 27. Dezember1 Anruf", "So., 20. Dezember2 Punkte zum Ansehen"]);
    expect(screen.queryByText(/Langer Text/)).toBeNull();
    // Points to read again wait for nobody.
    expect(screen.queryByText("1 offen")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "2 weitere anzeigen" }));
    expect(lines()).toHaveLength(6);
    expect(lines()[4]).toBe("Fr., 25. DezemberRuhiger Tag");
  });

  it("counts only a day with an unclear result and puts it on top", async () => {
    withNotifications([report(1, "2026-12-29"), report(2, "2026-12-28", { toCheck: 1, notes: ["Gesagt"] }), report(3, "2026-12-20", { toCheck: 1, toSettle: 1, notes: ["1 mit unklarem Ausgang"] })]);
    render(<Notifications />);
    expect(await screen.findByText("1 offen")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { expanded: false })[0]).toHaveTextContent("20. Dezember");
  });

  it("opens one day and marks it as read", async () => {
    const calls = withNotifications([report(1, "2026-12-29", { toCheck: 1, notes: ["Am Telefon gesagt"], modelCalls: 1200 }), report(2, "2026-12-28")]);
    render(<Notifications />);
    await userEvent.click(await screen.findByRole("button", { name: /1 Punkt zum Ansehen/ }));
    expect(screen.getByText("Am Telefon gesagt")).toBeInTheDocument();
    expect(screen.getByText("Modellaufrufe").nextSibling).toHaveTextContent("1.200");
    expect(screen.getByText("Langer Text 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Rückfrage/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Als gelesen markieren" }));
    await waitFor(() => expect(calls.filter(call => call.init?.method === "POST").map(call => call.url)).toEqual(["/api/lukas/meldungen/1/read"]));
    await userEvent.click(screen.getByRole("button", { name: /1 Punkt zum Ansehen/ }));
    expect(screen.queryByText("Am Telefon gesagt")).toBeNull();
  });

  it("marks all of them as read with one tap, without an answer to Lukas", async () => {
    const calls = withNotifications([report(1, "2026-12-27"), report(2, "2026-12-29"), pending]);
    render(<Notifications />);
    await userEvent.click(await screen.findByRole("button", { name: "Alle gelesen" }));
    await waitFor(() => expect(calls.filter(call => call.init?.method === "POST").map(call => [call.url, call.init?.body])).toEqual([["/api/lukas/meldungen/2/read", undefined], ["/api/lukas/meldungen/1/read", undefined]]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so if a report could not be marked", async () => {
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => init?.method === "POST" ? Response.json({ ok: false }) : Response.json([report(1, "2026-12-27")]));
    render(<Notifications />);
    await userEvent.click(await screen.findByRole("button", { name: "Alle gelesen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Bericht konnte nicht als gelesen markiert werden.");
  });

  it("speaks English and keeps read reports folded", async () => {
    withNotifications([report(1, "2026-12-29", { toCheck: 1, notes: ["x"] }), { ...report(2, "2026-12-28", { chats: 2 }), status: "erledigt" }]);
    render(<LanguageProvider start="en"><Notifications /></LanguageProvider>);
    expect(await screen.findByRole("button", { name: "Tue, December 291 point to look at" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeInTheDocument();
    expect(screen.getByText("Tagesbericht 28.12.2026").closest("details")).not.toHaveAttribute("open");
  });
});
