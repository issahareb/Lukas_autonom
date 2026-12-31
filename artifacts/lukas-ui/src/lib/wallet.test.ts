// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from "vitest";
import { approvalPreview, approvalTarget, plainAddress, plainTarget } from "./approval-preview";
import { belongsTo, cardParts, dropCode, entryTone, expiryInput, groupDigits, keepCode, keptCode, newAccountFromSteps, withPlaceholders, type WalletItem } from "./wallet";

const step = (tool: string, result: string, ok = true) => ({ tool, input: "{}", result, ok, ms: 1 });

it("reads a request for a new account only from the wallet tool and its own conversation", () => {
  const card = { surface: "lukas-wallet", id: "a", conversationId: 7, titel: "Reddit", domain: "reddit.com", benutzer: "", sitzung: "reddit-com" };
  expect(newAccountFromSteps([step("wallet", JSON.stringify(card))], 7)?.domain).toBe("reddit.com");
  expect(newAccountFromSteps([step("wallet", JSON.stringify(card))], 8)).toBeNull();
  expect(newAccountFromSteps([step("fetch_url", JSON.stringify(card))], 7)).toBeNull();
  expect(newAccountFromSteps([step("wallet", JSON.stringify(card), false)], 7)).toBeNull();
  expect(newAccountFromSteps([step("wallet", JSON.stringify({ ...card, vorhanden: [1] }))], 7)).toBeNull();
  expect(newAccountFromSteps([step("wallet", "Benutzername geändert")], 7)).toBeNull();
});

it("formats what people type without getting in the way", () => {
  expect(groupDigits("4242424242424242")).toBe("4242 4242 4242 4242");
  expect(groupDigits("378282246310005")).toBe("3782 822463 10005");
  expect(expiryInput("03", "0")).toBe("03/"); expect(expiryInput("03", "03/")).toBe("03"); expect(expiryInput("0328", "03/2")).toBe("03/28");
  expect(cardParts("•••• 4242 · 03/28", new Date(2028, 2, 31)).expired).toBe(false);
  expect(cardParts("•••• 4242 · 03/28", new Date(2028, 3, 1))).toEqual({ number: "•••• 4242", expiry: "03/28", expired: true });
  expect(entryTone("reddit.com")).toBe(entryTone("reddit.com"));
});

it("offers a sign-in on its own website only", () => {
  const item = { domain: "reddit.com" } as WalletItem;
  expect(["reddit.com", "old.reddit.com", "notreddit.com", "reddit.com.evil.example", ""].map(site => belongsTo(item, site))).toEqual([true, false, false, false, false]);
});

it("forgets the code after two minutes", () => {
  vi.useFakeTimers(); keepCode("246810"); expect(keptCode()).toBe("246810");
  vi.advanceTimersByTime(121_000); expect(keptCode()).toBeNull();
  keepCode("246810"); dropCode(); expect(keptCode()).toBeNull(); vi.useRealTimers();
});

it("shows a payment and every browser step, and falls back to raw data for anything unknown", () => {
  const plan = { sitzung: "papierhaus", schritte: [{ art: "oeffne", url: "https://papierhaus.example" }, { art: "tippe", wahl: "#nr", text: "{{KARTE_NUMMER}}" }, { art: "taste" }], zahlung: { karte: 3, haendler: "papierhaus.example", betrag: 24.95, waehrung: "EUR" } };
  const view = approvalPreview("browser_do", JSON.stringify(plan));
  expect(view.form).toBe("browser"); expect(approvalTarget(view)).toBe("papierhaus.example");
  expect(view.felder[0]).toMatchObject({ art: "zahlung", karte: 3, betrag: 24.95 });
  expect(view.felder[1]).toMatchObject({ schritte: [{ was: "Öffnet", womit: "papierhaus.example" }, { was: "Schreibt", womit: "{{KARTE_NUMMER}}", wo: "nr" }, { was: "Drückt", womit: "Enter" }] });
  for (const more of [{ geheim: 1 }, { schritte: [{ art: "oeffne", url: "https://a.example", danach: "x" }] }, { schritte: [{ art: "toString" }] }, { zahlung: { karte: 3 } }]) {
    const raw = approvalPreview("browser_do", JSON.stringify({ ...plan, ...more })); expect(raw.form).toBe("felder");
  }
});

it("says in everyday words what happens on a page", () => {
  const view = approvalPreview("browser_do", JSON.stringify({ vorhaben: "Ich öffne den Warenkorb, um den Endpreis zu sehen.", sitzung: "lifeofvape", schritte: [{ art: "klicke", wahl: "text=Warenkorb" }, { art: "warte", ms: 1000 }] }));
  expect(view).toEqual({ form: "browser", vorhaben: "Ich öffne den Warenkorb, um den Endpreis zu sehen.", felder: [{ art: "schritte", name: "schritte", wert: "", schritte: [{ was: "Klickt auf", womit: "Warenkorb" }] }] });
  expect(JSON.stringify(approvalPreview("browser_do", JSON.stringify({ sitzung: "a", schritte: [{ art: "warte", ms: 1000 }] })))).not.toMatch(/1000|ms"/);
  for (const [found, words] of [["text='Jetzt kaufen'", "Jetzt kaufen"], ['button:has-text("Ja, ich bin über 18")', "Ja, ich bin über 18"], ['[aria-label="Menü öffnen"]', "Menü öffnen"], ["#submit-order", "submit order"], ["input[name=email]", "email"], ["Weiter", "Weiter"], ["button", "button"], ["button.primary-buy", "primary buy"], ["//a[text()='Weiter']", "Weiter"], ["Nr. #5", "Nr. #5"], ["Preis: 5.90", "Preis: 5.90"]]) expect(plainTarget(found)).toBe(words);
  expect([plainAddress("https://www.shop.example/vape?x=1"), plainAddress("https://shop.example/"), plainAddress("kein Link")]).toEqual(["shop.example/vape …", "shop.example", "kein Link"]);
});

it("names wallet values in a plan the way the wallet does", () => {
  expect(withPlaceholders("Hallo {{ADRESSE_VORNAME}}!")).toEqual(["Hallo ", { feld: "ADRESSE_VORNAME", label: "Vorname" }, "!"]);
  expect(withPlaceholders("{{PASSWORT}}{{toString}}{{API_KEY}}")).toEqual([{ feld: "PASSWORT", label: "Passwort" }, "{{toString}}", { feld: "API_KEY", label: "API_KEY" }]);
});
