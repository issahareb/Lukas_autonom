// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from "vitest";
import { agentId, agentLook } from "./agent-look";

const roles = ["ideenpruefer", "rechercheur", "scraper", "fehleranalyst", "coder", "code_reviewer", "macher", "analyst", "texter"];

it("gives every basic agent a face of its own", () => {
  const looks = roles.map(agentLook);
  expect(new Set(looks.map(one => JSON.stringify(one))).size).toBe(roles.length);
  // Not only the colour: no two share housing and eyes.
  expect(new Set(looks.map(one => `${one.shell}/${one.eyes}`)).size).toBe(roles.length);
});

it("draws an own agent the same every time", () => {
  expect(agentLook("marktbeobachter")).toEqual(agentLook("marktbeobachter"));
  expect(agentLook("marktbeobachter")).not.toEqual(agentLook("buchhaltung"));
  expect(agentId("Markt Beobachter")).toBe(agentId("markt  beobachter"));
});
