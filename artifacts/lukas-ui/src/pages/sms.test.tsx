// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SprachProvider as LanguageProvider } from "@/lib/i18n";
import { SmsArea } from "@/components/sms-panel";

const line = {
  id: 8,
  nummer: "+49123456781",
  text: "Receipt fixture",
  quelle: "dashboard",
  richtung: "raus",
  status: "SUCCESS",
  anbieterId: "demo-8",
  createdAt: "2026-12-19T13:40:00Z",
};

function show(start: "de" | "en" = "en", items: unknown[] = [line], result: unknown = {}, status = 200) {
  const calls: string[] = [];
  let checked = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      calls.push(path);
      if (path.endsWith("/8/delivery")) {
        checked = status === 200;
        return Response.json({ result: checked ? "recorded" : "unavailable" }, { status });
      }
      return Response.json(result, { status });
    }
    const done = { ...line, deliveryState: "delivered", deliveryCode: 201, deliveryAt: line.createdAt, deliveryCheckedAt: line.createdAt };
    return Response.json({ bereit: true, nachrichten: checked ? [done] : items });
  });
  render(
    <LanguageProvider start={start}>
      <SmsArea nummern={[]} />
    </LanguageProvider>,
  );
  return calls;
}

describe("SMS delivery versus provider acceptance", () => {
  it.each([
    [
      "de",
      "Von ClickSend angenommen · Zustellung offen",
      "Zustellung prüfen",
      "Zustellung ans Gerät bestätigt",
    ],
    ["en", "Accepted by ClickSend · Delivery pending", "Check delivery", "Delivery to handset confirmed"],
  ] as const)("checks in %s without sending or losing a draft", async (lang, initial, action, final) => {
    const calls = show(lang);
    expect(await screen.findByText(initial)).toBeInTheDocument();
    expect(screen.queryByText("SUCCESS")).toBeNull();
    expect(screen.getByText(line.nummer)).toBeInTheDocument();
    const draft = screen.getByRole("textbox", { name: lang === "de" ? "SMS-Text" : "SMS text" });
    await userEvent.click(draft);
    await userEvent.paste("a".repeat(159) + "€");
    expect(screen.getByText("2 SMS")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: action }));
    expect(await screen.findByText(final)).toBeInTheDocument();
    expect(draft).toHaveValue("a".repeat(159) + "€");
    expect(calls).toEqual(["/api/lukas/sms/8/delivery"]);
  });

  it.each([
    { deliveryCode: 200 },
    { deliveryAt: null },
    { deliveryCheckedAt: null },
    { deliveryCheckedAt: "yesterday" },
    { createdAt: "2026-12-01T10:00:00Z", deliveryAt: "2026-11-31T10:00:01Z", deliveryCheckedAt: "2026-12-01T10:00:02Z" },
    { deliveryAt: "2026-12-19T13:34:59Z" },
    { deliveryAt: "2026-12-19T13:45:01Z" },
    { anbieterId: null },
    { anbieterId: "bad id" },
    { deliveryState: "failed" },
  ])("holds incomplete or inconsistent saved reports for review %#", async (fields) => {
    const calls = show("en", [{
      ...line,
      deliveryState: "delivered",
      deliveryCode: 201,
      deliveryAt: line.createdAt,
      deliveryCheckedAt: line.createdAt,
      ...fields,
    }]);
    expect(await screen.findByText(/Delivery report inconclusive/)).toBeInTheDocument();
    expect(screen.queryByText("Delivery to handset confirmed")).toBeNull();
    expect(screen.queryByText("Delivery failed")).toBeNull();
    if ("anbieterId" in fields) {
      expect(screen.queryByRole("button", { name: "Check delivery" })).toBeNull();
    }
    expect(calls).toHaveLength(0);
  });

  it("keeps an existing status visible on receipt lookup failure", async () => {
    const calls = show("en", [line], {}, 503);
    await userEvent.click(await screen.findByRole("button", { name: "Check delivery" }));
    expect(await screen.findByText(/Could not verify delivery/)).toBeInTheDocument();
    expect(screen.getByText(/Delivery pending/)).toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  it("separates temporary, terminal, expired, conflicting, uncertain and inbound messages", async () => {
    show("en", [
      { ...line, id: 1, deliveryState: "pending", deliveryCode: 300, deliveryAt: line.createdAt, deliveryCheckedAt: line.createdAt },
      { ...line, id: 2, deliveryState: "failed", deliveryCode: 301, deliveryAt: line.createdAt, deliveryCheckedAt: line.createdAt },
      { ...line, id: 3, deliveryState: "unconfirmed", deliveryCode: 301 },
      { ...line, id: 4, deliveryState: "conflict", deliveryCode: 201 },
      { ...line, id: 5, status: "uncertain", anbieterId: null },
      { ...line, id: 6, status: "empfangen", richtung: "rein", anbieterId: null },
      { ...line, id: 7, status: "INVALID_RECIPIENT", anbieterId: null },
      { ...line, id: 8, deliveryState: "pending", deliveryCode: 200, deliveryAt: line.createdAt, deliveryCheckedAt: line.createdAt },
    ]);
    for (const label of [
      /Temporary network/,
      /Delivery failed/,
      /Delivery report inconclusive/,
      /Conflicting reports/,
      /Submission uncertain/,
      /Incoming SMS/,
      /Submission rejected/,
      /Delivery pending/,
    ]) {
      expect(await screen.findByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByText("Delivery to handset confirmed")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Check delivery" })).toHaveLength(5);
  });

  it.each([
    [{ ok: true, wiederholung: true }, 200, /Duplicate blocked/],
    [{ ok: false, status: "uncertain" }, 502, /Submission uncertain/],
    [{ ok: true, status: "SUCCESS", nummer: line.nummer, reference: "demo" }, 200, /Accepted by ClickSend/],
    [{ ok: true, status: "SUCCESS", nummer: line.nummer }, 200, /Submission uncertain/],
  ] as const)("only reports a new accepted SMS with an acknowledgement %#", async (reply, code, copy) => {
    const calls = show("en", [], reply, code);
    await userEvent.type(screen.getByPlaceholderText("+49…"), line.nummer);
    await userEvent.type(screen.getByRole("textbox", { name: "SMS text" }), "Example");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByText(copy)).toBeInTheDocument());
    expect(screen.queryByText(/Sent to|Delivery to handset confirmed/)).toBeNull();
    expect(calls).toEqual(["/api/lukas/sms"]);
  });
});
