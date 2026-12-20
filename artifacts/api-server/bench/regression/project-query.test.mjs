// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { loadModule, cleanUp } from "../load.mjs";
const level = await loadModule("../../lib/lukas-core/src/agent/memory-relevance.ts");
after(cleanUp);

test("a reviewed alias contributes one identity match when the requested property is present", () => {
  const identities = [{ id: "store", titel: "Beacon", aliases: ["Lighthouse"] }];
  const resolve = (text) => /\b(?:Beacon|Lighthouse)\b/i.test(text) ? identities : [];
  const query = level.prepareMemoryQuery("Beacon appointment", resolve);
  assert.equal(query.accepts("Lighthouse appointment"), true);
  assert.equal(query.accepts("Lighthouse balance", 1), false);
  assert.equal(query.accepts("Lighthouse balance. Appointment elsewhere.", 1), false);
  assert.equal(query.accepts("Lighthouse appointments", 1), false);
  assert.equal(query.accepts("Lighthouse https://unrelated.test/appointment", 1), false);
  assert.equal(query.accepts("Beacon balance", 1), false);
  assert.equal(query.accepts("Different appointment", 1), false);
  assert.equal(query.accepts("Lighthouse", 1), false);
  assert.equal(query.accepts("Lighthouse2 appointment", 1), false);
  assert.equal(query.accepts("Beacon appointment"), true);
  assert.equal(level.prepareMemoryQuery("Beacon appointment").accepts("Lighthouse appointment"), false);
});

test("the project shortcut cannot substitute for missing fields, multiple projects or an explicit work ID", () => {
  const sources = [
    { id: "store", titel: "Beacon", aliases: ["Lighthouse", "shared"] },
    { id: "kiosk", titel: "Temple", aliases: ["Museum", "shared"] },
  ];
  const resolve = (text) => sources.filter(item =>
    [item.titel, ...item.aliases].some(alias => text.split(/\s+/).includes(alias)));
  const lookup = (query) => level.prepareMemoryQuery(query, resolve);
  assert.equal(lookup("Beacon appointment").accepts("shared appointment", 1), false);
  assert.equal(lookup("shared appointment").accepts("Lighthouse appointment", 1), false);
  assert.equal(lookup("Beacon appointment").accepts("Museum appointment", 1), false);
  assert.equal(lookup("Beacon appointment").accepts("Museum appointment Lighthouse", 1), false);
  assert.equal(lookup("Beacon appointment date").accepts("Lighthouse appointment", 1), false);
  assert.equal(lookup("Beacon appointment PR 9").accepts("Lighthouse appointment PR 90", 1), false);
  assert.equal(lookup("Beacon appointment").accepts("Lighthouse appointment", 1), true);
});

async function configuredProjects(entries, key = "LUKAS_PROJEKTE", legacy) {
  const keys = ["LUKAS_PROJEKTE", "LUKAS_PROJECTS"];
  const previous = keys.map(k => process.env[k]);
  try {
    for (const k of keys) delete process.env[k];
    if (legacy) process.env.LUKAS_PROJEKTE = JSON.stringify(legacy);
    process.env[key] = JSON.stringify(entries);
    return await loadModule("src/lib/project-aliases.ts");
  } finally {
    keys.forEach((k,i) => {
      if (previous[i] === undefined) delete process.env[k];
      else process.env[k] = previous[i];
    });
  }
}

test("project descriptions accept the documented English title and existing installations", async () => {
  const entry = { id: "beacon", title: "Bay District", aliases: ["House of Light"] };
  for (const name of ["LUKAS_PROJEKTE", "LUKAS_PROJECTS"]) {
    const aliases = await configuredProjects([entry], name);
    assert.equal(aliases.projektFuerAlias("House of Light")?.titel, "Bay District");
    assert.equal(aliases.projektFuerAlias("House of Darkness"), undefined);
    assert.equal(aliases.projektFuerAlias("https://unrelated.test/House_of_Light"), undefined);
  }
  const legacy = await configuredProjects([{ ...entry, title: undefined, titel: "Leuchtturm" }]);
  assert.equal(legacy.projektFuerAlias(entry.id)?.titel, "Leuchtturm");
  const priority = await configuredProjects([entry], "LUKAS_PROJECTS", [{ id: "another" }]);
  assert.equal(priority.projektFuerAlias("another"), undefined);
  const empty = await configuredProjects([], "LUKAS_PROJECTS", [entry]);
  assert.equal(empty.projektFuerAlias("beacon"), undefined);
});
