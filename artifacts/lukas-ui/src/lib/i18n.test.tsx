// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { EN } from "./i18n-en";
import { aktiveSprache as activeLanguage, gespeicherteWahl as savedPreference, SprachProvider as LanguageProvider, spracheAusSystem as languageFromSystem, uebersetze as translateText, useSprache as useLanguage } from "./i18n";

it("keeps all placeholders intact, including repeated placeholders", () => {
  const keys = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  for (const [source, translated] of Object.entries(EN)) {
    expect(translated.trim().length,source).toBeGreaterThan(0);
    expect(keys(translated),source).toEqual(keys(source));
    expect(translateText("de",source)).toBe(source);
  }
  expect(translateText("en","{count} Tokens",{count:"1,207"})).toBe("1,207 tokens");
});
it("does not interpret unknown labels, protocol values or inherited properties", () => {
  for (const key of ["neuer Hinweis", "constructor", "__proto__", "toString", "lies_ergebnis"]) {
    expect(translateText("en",key)).toBe(key);
  }
  expect(translateText("en","{constructor} {n} {missing}",{n:0})).toBe("{constructor} 0 {missing}");
  expect(translateText("en","{count} Tokens",{count:"$1 {count}"})).toBe("$1 {count} tokens");
});
it("retains stored choices and the first supported language behavior", () => {
  expect(activeLanguage("auto")).toBe("de");
  expect(languageFromSystem([""," DE_at "])).toBe("de");
  expect(languageFromSystem(["en-GB","de-DE"])).toBe("en");
  expect(languageFromSystem(undefined)).toBe("en");
  localStorage.setItem("lukas_sprache","unexpected");
  expect(savedPreference()).toBe("auto");
  localStorage.setItem("lukas_sprache","en");
  expect(activeLanguage()).toBe("en");
});
it("switches controls locally, retains German fallback and restores automatic mode", async () => {
  const fetch = vi.fn(() => { throw Error("language switch must stay local"); });
  vi.stubGlobal("fetch",fetch);
  function Controls() {
    const {locale,t,setzeWahl: setPreference}=useLanguage();
    return <><button onClick={()=>setPreference("en")}>{t("Not-Stopp")}</button>
      <button onClick={()=>setPreference("auto")}>{locale}</button></>;
  }
  render(<LanguageProvider start="de"><Controls/></LanguageProvider>);
  await userEvent.click(screen.getByText("Not-Stopp"));
  expect(document.documentElement.lang).toBe("en");
  expect(screen.getByText("Emergency stop")).toBeInTheDocument();
  expect(localStorage.getItem("lukas_sprache")).toBe("en");
  await userEvent.click(screen.getByText("en-US"));
  expect(document.documentElement.lang).toBe("de");
  expect(localStorage.getItem("lukas_sprache")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
