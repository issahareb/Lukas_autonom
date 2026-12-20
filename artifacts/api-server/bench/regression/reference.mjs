// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {cleanUp} from "../load.mjs";

const groups = ["security","memory","recovery","loop","routing"];
export const revision = "6247020f5ae409f9c5920da944e8b1308b086168";

export function checkCases(expected, observed) {
  let total = 0;
  for (const [group, ids] of Object.entries(expected)) {
    if (!Array.isArray(observed[group])) throw new Error(`missing ${group} results`);
    if (!ids.length || new Set(ids).size !== ids.length) throw new Error("invalid baseline");
    const seen = new Set();
    for (const {id, ergebnis: verdict} of observed[group]) {
      if (!id || seen.has(id)) throw new Error(`${group}: invalid or repeated case ${id}`);
      if (verdict !== "PASS") throw new Error(`${group}: ${id} returned ${verdict}`);
      seen.add(id);
      total++;
    }
    for (const id of ids) if (!seen.has(id)) throw new Error(`${group}: missing ${id}`);
  }
  if (!total) throw new Error("empty baseline");
  return total;
}

export function fixtureDigests() {
  return Object.fromEntries(["memory","routing"].map(name => {
    const bytes=readFileSync(new URL("../fixtures/"+name+".json",import.meta.url));
    return [name,createHash("sha256").update(bytes).digest("hex")];
  }));
}

export async function collect() {
  const cases={}, observations={};
  try {
    for (const name of groups) {
      const suite=await import("../cases/"+name+".mjs");
      const result=await suite.lauf();
      if (result.gesamt!==result.faelle.length) throw new Error("Incomplete "+name+" case log");
      cases[name]=result.faelle.map(({id,ergebnis})=>({id,ergebnis}));
      // Timings have their own integration report. Do not mask rank or contamination changes.
      observations[name]=Object.fromEntries(Object.entries(result.kennzahlen??{}).filter(([key])=>!key.endsWith(" (ms)")));
    }
    return {cases, observations};
  } finally {cleanUp();}
}
