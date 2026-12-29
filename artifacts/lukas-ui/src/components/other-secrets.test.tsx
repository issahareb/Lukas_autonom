// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The access page. The test that counts here is a negative: this surface must NEVER display a stored
 * value — not as points, not grayed out, not behind a click. She doesn’t even know it because the
 * API doesn’t release it, and the test states that this remains the case. Two things that go wrong
 * in everyday life: the value field must be empty immediately after saving (otherwise it takes a
 * screenshot or a look over the shoulder), and without a set key the page must SAY it instead of
 * quietly saving nothing.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OtherSecrets } from "./other-secrets";

type Call = { url: string; init?: RequestInit };

const entry = {
  sitzung: "higgsfield",
  feld: "PASSWORT",
  notiz: "Studio-Login",
  zuletztBenutzt: null,
  createdAt: new Date().toISOString(),
};

function withAnswer(data: unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const body = init && init.method && init.method !== "GET" ? {} : data;
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });
  return calls;
}

describe("Access", () => {
  it("shows the placeholder, but never a value", async () => {
    /*
     * The answer contains deliberately additional fields that a server could send after an
     * inadvertent change. If something comes on the screen, the test will fall — even if it is
     * "only" the cryptotext.
     */
    withAnswer({
      bereit: true,
      zugaenge: [{ ...entry, geheim: "AAA:BBB:CCC", wert: "S3hr-Geheim!" }],
    });
    render(<OtherSecrets />);

    expect(await screen.findByText("{{PASSWORT}}")).toBeInTheDocument();
    expect(screen.getByText("higgsfield")).toBeInTheDocument();
    expect(screen.getByText("Studio-Login")).toBeInTheDocument();

    expect(document.body.textContent).not.toContain("S3hr-Geheim!");
    expect(document.body.textContent).not.toContain("AAA:BBB:CCC");
  });

  it("Send the new access to the right route", async () => {
    const calls = withAnswer({ bereit: true, zugaenge: [] });
    render(<OtherSecrets />);
    await screen.findByText(/Noch nichts hinterlegt/);

    await userEvent.type(screen.getByLabelText(/Sitzung/), "higgsfield");
    await userEvent.type(screen.getByLabelText(/^Feld$/), "PASSWORT");
    await userEvent.type(screen.getByLabelText(/^Wert$/), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));

    await waitFor(() => {
      const put = calls.find((r) => r.init?.method === "PUT");
      expect(put?.url).toBe("/api/lukas/zugaenge");
      expect(JSON.parse(String(put?.init?.body))).toMatchObject({
        sitzung: "higgsfield",
        feld: "PASSWORT",
        wert: "geheim123",
      });
    });
  });

  it("emptys the value field immediately after saving", async () => {
    withAnswer({ bereit: true, zugaenge: [] });
    render(<OtherSecrets />);
    await screen.findByText(/Noch nichts hinterlegt/);

    await userEvent.type(screen.getByLabelText(/Sitzung/), "x");
    await userEvent.type(screen.getByLabelText(/^Feld$/), "PIN");
    const valueField = screen.getByLabelText(/^Wert$/);
    await userEvent.type(valueField, "4711");
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));

    await waitFor(() => expect(valueField).toHaveValue(""));
  });

  it("And then you start to hide the input when you tap.", async () => {
    withAnswer({ bereit: true, zugaenge: [] });
    render(<OtherSecrets />);
    await screen.findByText(/Noch nichts hinterlegt/);
    expect(screen.getByLabelText(/^Wert$/)).toHaveAttribute("type", "password");
  });

  it("does not store without session, field and value", async () => {
    const calls = withAnswer({ bereit: true, zugaenge: [] });
    render(<OtherSecrets />);
    await screen.findByText(/Noch nichts hinterlegt/);

    const taste = screen.getByRole("button", { name: /Speichern/ });
    expect(taste).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/Sitzung/), "x");
    await userEvent.type(screen.getByLabelText(/^Feld$/), "PIN");
    expect(taste).toBeDisabled(); // The value is still missing
    expect(calls.some((r) => r.init?.method === "PUT")).toBe(false);
  });

  /*
   * Without a key, nothing is stored on the server side. If the page does not say so, Anna typed in
   * his password, saw no error and thought it was ready now — and later wondered about a failed
   * login.
   */
  it("says it when no key is set", async () => {
    withAnswer({ bereit: false, zugaenge: [] });
    render(<OtherSecrets />);
    expect(await screen.findByText(/Kein Schlüssel gesetzt/)).toBeInTheDocument();
    expect(screen.getByText(/LUKAS_TRESOR_SCHLUESSEL/)).toBeInTheDocument();
  });

  it("Deletes over session and field", async () => {
    const calls = withAnswer({ bereit: true, zugaenge: [entry] });
    render(<OtherSecrets />);
    await screen.findByText("{{PASSWORT}}");

    await userEvent.click(screen.getByRole("button", { name: /PASSWORT löschen/ }));

    await waitFor(() => {
      const away = calls.find((r) => r.init?.method === "DELETE");
      expect(away?.url).toBe("/api/lukas/zugaenge/higgsfield/PASSWORT");
    });
  });

  it("Shows the reason if the server refuses", async () => {
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === "PUT"
          ? new Response(JSON.stringify({ error: "\"mein feld\" taugt nicht als Feldname." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            })
          : new Response(JSON.stringify({ bereit: true, zugaenge: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
      ),
    );
    render(<OtherSecrets />);
    await screen.findByText(/Noch nichts hinterlegt/);

    await userEvent.type(screen.getByLabelText(/Sitzung/), "x");
    await userEvent.type(screen.getByLabelText(/^Feld$/), "y");
    await userEvent.type(screen.getByLabelText(/^Wert$/), "z");
    await userEvent.click(screen.getByRole("button", { name: /Speichern/ }));

    expect(await screen.findByText(/taugt nicht als Feldname/)).toBeInTheDocument();
  });
});
