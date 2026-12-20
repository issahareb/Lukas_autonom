// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AuthGate } from "@/components/auth-gate";
import { LanguageSelect } from "@/components/language-select";
import { ErinnerungsImport as MemoryImport } from "@/components/memory-import";
import { TelefonAnleitung as PhoneGuide } from "@/components/phone-guide";
import { beschrifte as labelValue } from "@/components/tool-steps";
import { BEREICHE as AREAS, ARTEN as KINDS } from "@/components/brain/model";
import { KI_ANBIETER as AI_PROVIDER, importPrompt } from "./ai-providers";
import { bereiche as areas, navigation, navigationGroups } from "./navigation";
import { SprachProvider as LanguageProvider, uebersetze as translateText } from "./i18n";
import { EN } from "./i18n-en";
import { stimmung as mood, zielstand as goalState } from "./words";

afterEach(() => vi.unstubAllGlobals());

it("changes language before sign-in and preserves typed values and login errors", async () => {
  const request = vi.fn(async () => new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", request);
  const user = userEvent.setup();
  render(<LanguageProvider start="en"><AuthGate>private</AuthGate></LanguageProvider>);
  const code = await screen.findByPlaceholderText("Access code");
  await user.type(code, "Zusammenarbeit");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByText(/Incorrect access code/)).toBeInTheDocument();
  expect(screen.queryByText("private")).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole("combobox", { name: "Language" }), "de");
  expect(screen.getByText(/Falscher Zugangscode/)).toBeInTheDocument();
  expect(screen.getByPlaceholderText("Zugangscode")).toHaveValue("Zusammenarbeit");
  expect(localStorage.getItem("lukas_token")).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it("translates the memory import instructions and keeps names and private input unchanged", async () => {
  const user = userEvent.setup();
  const request = vi.fn(() => { throw Error("offline test"); });
  vi.stubGlobal("fetch", request);
  render(<LanguageProvider start="en"><LanguageSelect/><MemoryImport/></LanguageProvider>);
  await user.click(screen.getByRole("button", { name: "Claude" }));
  expect(await screen.findByText("1. Send this prompt to Claude")).toBeInTheDocument();
  expect(screen.getByText(/If you can search previous chats/)).toHaveTextContent(/Exclude passwords/);
  const draft = screen.getByRole("textbox");
  await user.type(draft, "Gespräche und Ziele");
  await user.selectOptions(screen.getByRole("combobox"), "de");
  expect(screen.getByRole("textbox")).toHaveValue("Gespräche und Ziele");
  expect(screen.getByText(/Wenn du frühere Chats durchsuchen kannst/)).toHaveTextContent(/Keine Passwörter/);
  expect(request).not.toHaveBeenCalled();
});

it("localizes offline phone setup without starting any call", () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  render(<LanguageProvider start="en"><PhoneGuide/></LanguageProvider>);
  expect(screen.getByText("Server variables")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Set up with Lukas" })).toBeEnabled();
  expect(request).not.toHaveBeenCalled();
});

it("has English translations for the dynamic navigation, memory map and provider instructions", () => {
  const invariant = new Set(["Chat","Studio","Skills","System","Episode","Agent","Team"]);
  const keys = [
    ...navigation.flatMap(n => "kurz" in n ? [n.label, n.kurz] : [n.label]),
    ...navigationGroups, ...areas.map(b => b.label),
    ...AREAS.map(b => b.name), ...Object.values(KINDS),
    ...AI_PROVIDER.map(a => a.hinweis),
  ];
  for (const key of keys) {
    if (!invariant.has(key)) expect(EN[key], key).toBeTruthy();
  }
  for (const provider of AI_PROVIDER.filter(a => a.prompt)) {
    expect(importPrompt(provider, (key, vars) => translateText("de", key, vars))).toBe(provider.prompt);
    expect(importPrompt(provider, (key, vars) => translateText("en", key, vars))).toMatch(/List everything/);
  }
});

it("keeps raw tool IDs and status values separate from their display names", () => {
  const t = (key: string) => translateText("en", key);
  expect(labelValue("query_memory", t).label).toBe("Searched memories");
  expect(labelValue("Ziele", t).label).toBe("Ziele");
  expect(mood("focused", t)).toBe("focused");
  expect(goalState("completed", t)).toBe("Completed");
  expect(goalState("Wissen", t)).toBe("Wissen");
  expect(goalState("toString", t)).toBe("toString");
});
