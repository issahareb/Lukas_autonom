// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { lege as create, normalisiere as normalize, umfeld as environment, type Gehirn as Brain, type Knoten as Nodes } from "./model";

const node = (id: string, art = "erinnerung"): Nodes => ({
  id,
  art,
  titel: id,
  gewicht: 0.5,
  text: "",
  daten: {},
  datei: "",
  ordner: "",
});
const graph = (): Brain => ({
  stand: "2026-09-15",
  zahlen: {},
  knoten: [
    node("lukas", "identitaet"),
    node("a", "thema"),
    node("b"),
    node("c", "aussage"),
    node("island"),
  ],
  kanten: [
    { von: "lukas", nach: "a", art: "kennt", gewicht: 1 },
    { von: "a", nach: "b", art: "Thema", gewicht: 0.5 },
    { von: "b", nach: "c", art: "belegt", gewicht: 0.5 },
  ],
});

describe("Memory room", () => {
  it("Provides the same positions for reclassified API data", () => {
    const a = graph(),
      b = graph();
    b.knoten.reverse();
    b.kanten.reverse();
    expect(create(normalize(a))).toEqual(create(normalize(b)));
  });
  it("discards broken endpoints and duplicate IDs without inventing new relationships", () => {
    const g = graph();
    g.knoten.push(node("a"));
    g.knoten[2].gewicht = NaN;
    g.kanten.push(
      { von: "missing", nach: "b", art: "fehlt", gewicht: 1 },
      { von: "b", nach: "b", art: "selbst", gewicht: 1 },
    );
    const clean = normalize(g);
    expect(clean.knoten).toHaveLength(5);
    expect(clean.kanten).toHaveLength(3);
    expect([...create(clean).positionen].every(Number.isFinite)).toBe(true);
  });
  it("shows only reachable neighbors up to the selected depth, regardless of edge direction", () => {
    const g = graph(),
      all = new Set(g.knoten.map((k) => k.id));
    expect([...environment(g, "b", all, 1).keys()].sort()).toEqual(["a", "b", "c"]);
    expect(environment(g, "b", all, 2).get("lukas")).toBe(2);
    expect(environment(g, "b", all, 2).has("island")).toBe(false);
  });
  it("does not pass through filtered nodes", () => {
    const g = graph(),
      visible = new Set(["lukas", "b", "c"]);
    expect([...environment(g, "b", visible, 2).keys()].sort()).toEqual(["b", "c"]);
    expect(environment(g, "a", visible, 2).size).toBe(0);
  });
  it("treats empty and isolated graphene without NaN", () => {
    const g: Brain = { stand: "", zahlen: {}, knoten: [], kanten: [] };
    expect(create(g).positionen.length).toBe(0);
    g.knoten = [node("alone")];
    expect([...create(g).positionen].every(Number.isFinite)).toBe(true);
  });
});
