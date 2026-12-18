// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { EN } from "./i18n-en";
import { aktiveSprache, gespeicherteWahl, SprachProvider, spracheAusSystem, uebersetze, useSprache } from "./i18n";

it("keeps all placeholders intact, including repeated placeholders", () => {
  const keys = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  for (const [source, translated] of Object.entries(EN)) {
    expect(translated.trim().length,source).toBeGreaterThan(0);
    expect(keys(translated),source).toEqual(keys(source));
    expect(uebersetze("de",source)).toBe(source);
  }
  expect(uebersetze("en","{count} Tokens",{count:"1,207"})).toBe("1,207 tokens");
});
it("does not interpret unknown labels, protocol values or inherited properties", () => {
  for (const key of ["neuer Hinweis", "constructor", "__proto__", "toString", "lies_ergebnis"]) {
    expect(uebersetze("en",key)).toBe(key);
  }
  expect(uebersetze("en","{constructor} {n} {missing}",{n:0})).toBe("{constructor} 0 {missing}");
  expect(uebersetze("en","{count} Tokens",{count:"$1 {count}"})).toBe("$1 {count} tokens");
});
it("retains stored choices and the first supported language behavior", () => {
  expect(aktiveSprache("auto")).toBe("de");
  expect(spracheAusSystem([""," DE_at "])).toBe("de");
  expect(spracheAusSystem(["en-GB","de-DE"])).toBe("en");
  expect(spracheAusSystem(undefined)).toBe("en");
  localStorage.setItem("lukas_sprache","unexpected");
  expect(gespeicherteWahl()).toBe("auto");
  localStorage.setItem("lukas_sprache","en");
  expect(aktiveSprache()).toBe("en");
});
it("switches controls locally, retains German fallback and restores automatic mode", async () => {
  const fetch = vi.fn(() => { throw Error("language switch must stay local"); });
  vi.stubGlobal("fetch",fetch);
  function Controls() {
    const {locale,t,setzeWahl}=useSprache();
    return <><button onClick={()=>setzeWahl("en")}>{t("Not-Stopp")}</button>
      <button onClick={()=>setzeWahl("auto")}>{locale}</button></>;
  }
  render(<SprachProvider start="de"><Controls/></SprachProvider>);
  await userEvent.click(screen.getByText("Not-Stopp"));
  expect(document.documentElement.lang).toBe("en");
  expect(screen.getByText("Emergency stop")).toBeInTheDocument();
  expect(localStorage.getItem("lukas_sprache")).toBe("en");
  await userEvent.click(screen.getByText("en-US"));
  expect(document.documentElement.lang).toBe("de");
  expect(localStorage.getItem("lukas_sprache")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
