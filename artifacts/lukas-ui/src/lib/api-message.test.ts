// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from "vitest";
import { apiErrorKeys, apiMessage } from "./api-message";
import { uebersetze as translateText } from "./i18n";
import { EN } from "./i18n-en";

const english = (text: string) => translateText("en", text);
const german = (text: string) => translateText("de", text);

it("uses the chosen language even when endpoints return different languages", () => {
  for (const [wire, key] of apiErrorKeys) {
    expect(apiMessage(wire, german)).toBe(key);
    expect(EN[key]?.trim(), wire).toBeTruthy();
    expect(apiMessage(wire, english)).toBe(EN[key]);
  }
  expect(apiMessage("HTTP 403 Forbidden: Origin nicht erlaubt", english)).toBe("HTTP 403 Forbidden: Origin not allowed");
  expect(apiMessage("Keine Datei erhalten", english)).toBe("No file received");
  expect(apiMessage("Failed to get conversations", german)).toBe("Gespräche konnten nicht geladen werden.");
  expect(apiMessage("Failed to fetch", english)).toBe("Could not connect to the server.");
});

it("preserves external details and never interpolates unknown text", () => {
  for (const text of ["HTTP 502", "__proto__", "constructor", "model X {key} $1", "Error: Keine Datei erhalten", "Unknown\nprovider"]) {
    expect(apiMessage(text, english)).toBe(text);
    expect(apiMessage(text, german)).toBe(text);
  }
  expect(apiMessage(null as unknown as string, english)).toBe("Error");
});
