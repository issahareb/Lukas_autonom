// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from "vitest";
import { translateText } from "@/lib/i18n";
import { matchingCommands, slashCommands } from "./commands";

const de = slashCommands((text, values) => translateText("de", text, values));
const found = (draft: string) => matchingCommands(draft, de).map(c => c.name);

it("offers every command after a slash and narrows while typing", () => {
  expect(found("/")).toEqual(["ziel", "agent", "recherche", "heute", "zusammenfassen", "schreiben", "übersetzen"]);
  expect(found("/z")).toEqual(["ziel", "zusammenfassen"]);
  // Without the dots, in capitals and by the English name.
  expect(found("/UBER")).toEqual(["übersetzen"]);
  expect(found("/goal")).toEqual(["ziel"]);
  expect(found("/quatsch")).toEqual([]);
});

it("stays out of the way of ordinary messages", () => {
  for (const draft of ["", "1/2", "/ziel laufen", " /ziel", "und/oder"]) expect(found(draft)).toEqual([]);
});
