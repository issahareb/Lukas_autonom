// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { t as translate } from "@/lib/i18n";
export type Nodes = {
  id: string;
  art: string;
  titel: string;
  gewicht: number;
  text: string;
  daten: Record<string, string | number | boolean>;
  datei: string;
  ordner: string;
};
export type Edge = { von: string; nach: string; art: string; gewicht: number };
export type Brain = {
  stand: string;
  knoten: Nodes[];
  kanten: Edge[];
  zahlen: Record<string, number>;
};
export type Room = {
  positionen: Float32Array;
  regionen: Uint8Array;
  grad: Uint32Array;
};

// Content areas, no claim about biological brain areas.
export const AREAS = [
  { name: "Erinnerungen", farbe: "#78baff", mitte: [-76, 20, 0] },
  { name: "Wissen", farbe: "#9f99ff", mitte: [70, 28, -8] },
  { name: "Erlebnisse", farbe: "#65d8ce", mitte: [-44, -63, 18] },
  { name: "Ziele", farbe: "#e8c687", mitte: [40, 91, -15] },
  { name: "Beziehungen", farbe: "#87c8bc", mitte: [77, -52, 12] },
  { name: "Gefühle", farbe: "#d7a1d8", mitte: [-57, 91, -18] },
] as const;
export const KINDS: Record<string, string> = {
  identitaet: "Identität",
  erinnerung: "Erinnerung",
  kategorie: "Kategorie",
  thema: "Thema",
  subjekt: "Subjekt",
  aussage: "Aussage",
  episode: "Episode",
  episodenart: "Episodenart",
  tagebuch: "Tagebuch",
  ziel: "Ziel",
  strategie: "Strategie",
  agent: "Agent",
  mitarbeiter: "Team",
  gefuehl: "Gefühl",
  meldung: "Meldung",
};
export function area(art: string): number {
  if (["subjekt", "aussage"].includes(art)) return 1;
  if (["episode", "episodenart", "tagebuch", "meldung"].includes(art)) return 2;
  if (["ziel", "strategie"].includes(art)) return 3;
  if (["agent", "mitarbeiter"].includes(art)) return 4;
  if (art === "gefuehl") return 5;
  return 0;
}
export const isHub = (art: string) =>
  ["identitaet", "thema", "kategorie", "subjekt", "episodenart"].includes(art);
export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++)
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
export function normalize(g: Brain): Brain {
  if (!g || !Array.isArray(g.knoten) || !Array.isArray(g.kanten))
    throw new Error(translate("Invalid memory data."));
  const ids = new Set<string>();
  const nodes = g.knoten
    .filter((k) => {
      if (!k || typeof k.id !== "string" || ids.has(k.id)) return false;
      ids.add(k.id);
      return true;
    })
    .map((k) => ({
      ...k,
      art: k.art || "erinnerung",
      titel: String(k.titel || k.id),
      text: String(k.text || ""),
      daten: k.daten || {},
      gewicht: Number.isFinite(k.gewicht)
        ? Math.max(0, Math.min(1, k.gewicht))
        : 0.2,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const edges = g.kanten
    .filter((e) => e && ids.has(e.von) && ids.has(e.nach) && e.von !== e.nach)
    .map((e) => ({
      ...e,
      gewicht: Number.isFinite(e.gewicht)
        ? Math.max(0, Math.min(1, e.gewicht))
        : 0.5,
    }))
    .sort((a, b) =>
      `${a.von}/${a.nach}/${a.art}`.localeCompare(
        `${b.von}/${b.nach}/${b.art}`,
      ),
    );
  return { ...g, knoten: nodes, kanten: edges };
}

/** Stable, bounded clustered layout. All iterations run in a module worker. */
export function create(g: Brain): Room {
  const n = g.knoten.length;
  const positions = new Float32Array(n * 3);
  const regions = new Uint8Array(n);
  const grad = new Uint32Array(n);
  const idx = new Map(g.knoten.map((k, i) => [k.id, i]));
  const pairs = g.kanten.map((e) => [
    idx.get(e.von)!,
    idx.get(e.nach)!,
    e.gewicht,
  ]);
  const anchors = new Float32Array(n * 3);
  const neighbors: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of pairs) {
    grad[a]++;
    grad[b]++;
    neighbors[a].push(b);
    neighbors[b].push(a);
  }
  const areaCounts = AREAS.map(
    (_, r) =>
      g.knoten.filter((k) => k.art !== "identitaet" && area(k.art) === r)
        .length,
  );
  g.knoten.forEach((k, i) => {
    const r = area(k.art);
    regions[i] = r;
    if (k.art === "identitaet") return;
    const h = hash(k.id);
    const u = (h % 65521) / 65521;
    const v = (hash(k.id + ":v") % 65521) / 65521;
    const w = (hash(k.id + ":w") % 65521) / 65521;
    const theta = u * Math.PI * 2,
      z = 2 * v - 1;
    const radius =
      (24 + Math.min(34, Math.cbrt(areaCounts[r]) * 5)) * Math.cbrt(0.1 + w * 0.9);
    const xy = Math.sqrt(1 - z * z);
    const c = AREAS[r].mitte;
    positions.set(
      [
        c[0] + Math.cos(theta) * xy * radius,
        c[1] + Math.sin(theta) * xy * radius * 0.78,
        c[2] + z * radius * 0.95,
      ],
      i * 3,
    );
  });
  anchors.set(positions);
  // Child memories settle near their real topic/category, never invented edges.
  g.knoten.forEach((k, i) => {
    if (isHub(k.art)) return;
    const hubs = neighbors[i].filter(
      (j) =>
        isHub(g.knoten[j].art) &&
        g.knoten[j].art !== "identitaet" &&
        regions[j] === regions[i],
    );
    if (!hubs.length) return;
    for (let d = 0; d < 3; d++)
      anchors[i * 3 + d] =
        anchors[i * 3 + d] * 0.45 +
        (hubs.reduce((s, j) => s + positions[j * 3 + d], 0) / hubs.length) *
          0.55;
  });
  const forces = new Float32Array(n * 3),
    cell = 14;
  for (let step = 0; step < 65; step++) {
    forces.fill(0);
    const grid = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const p = i * 3,
        key = `${Math.floor(positions[p] / cell)},${Math.floor(positions[p + 1] / cell)},${Math.floor(positions[p + 2] / cell)}`;
      const list = grid.get(key);
      if (list) list.push(i);
      else grid.set(key, [i]);
    }
    for (let i = 0; i < n; i++) {
      const p = i * 3,
        cx = Math.floor(positions[p] / cell),
        cy = Math.floor(positions[p + 1] / cell),
        cz = Math.floor(positions[p + 2] / cell);
      for (let x = -1; x <= 1; x++)
        for (let y = -1; y <= 1; y++)
          for (let z = -1; z <= 1; z++) {
            for (const j of grid.get(`${cx + x},${cy + y},${cz + z}`) ?? []) {
              if (j <= i) continue;
              const q = j * 3,
                dx = positions[p] - positions[q],
                dy = positions[p + 1] - positions[q + 1],
                dz = positions[p + 2] - positions[q + 2];
              const d2 = Math.max(0.2, dx * dx + dy * dy + dz * dz),
                f = Math.min(1.2, 13 / d2);
              for (const [d, delta] of [
                [0, dx],
                [1, dy],
                [2, dz],
              ]) {
                forces[p + d] += delta * f;
                forces[q + d] -= delta * f;
              }
            }
          }
    }
    for (const [a, b, weight] of pairs) {
      if (
        regions[a] !== regions[b] ||
        g.knoten[a].art === "identitaet" ||
        g.knoten[b].art === "identitaet"
      )
        continue;
      const f = 0.004 + weight * 0.008;
      for (let d = 0; d < 3; d++) {
        const delta = (positions[b * 3 + d] - positions[a * 3 + d]) * f;
        forces[a * 3 + d] += delta;
        forces[b * 3 + d] -= delta;
      }
    }
    for (let i = 0; i < n; i++) {
      if (g.knoten[i].art === "identitaet") continue;
      for (let d = 0; d < 3; d++) {
        const p = i * 3 + d;
        positions[p] +=
          Math.max(
            -2,
            Math.min(2, forces[p] + (anchors[p] - positions[p]) * 0.06),
          ) *
          (1 - step / 90);
      }
    }
  }
  return { positionen: positions, regionen: regions, grad };
}

/** Undirected exploration of stored relations, restricted to visible nodes. */
export function environment(
  g: Brain,
  start: string | null,
  visible: Set<string>,
  depth: number,
): Map<string, number> {
  const dist = new Map<string, number>();
  if (!start || !visible.has(start)) return dist;
  const adj = new Map<string, string[]>();
  for (const e of g.kanten) {
    if (!visible.has(e.von) || !visible.has(e.nach)) continue;
    for (const [a, b] of [
      [e.von, e.nach],
      [e.nach, e.von],
    ]) {
      const l = adj.get(a);
      if (l) l.push(b);
      else adj.set(a, [b]);
    }
  }
  const queue = [start];
  dist.set(start, 0);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i],
      d = dist.get(id)!;
    if (d >= depth) continue;
    for (const next of adj.get(id) ?? [])
      if (!dist.has(next)) {
        dist.set(next, d + 1);
        queue.push(next);
      }
  }
  return dist;
}

// Preserve the existing module API for consumers.
export type { Nodes as Knoten };
export type { Edge as Kante };
export type { Brain as Gehirn };
export type { Room as Raum };
export { AREAS as BEREICHE };
export { KINDS as ARTEN };
export { area as bereich };
export { isHub as istHub };
export { normalize as normalisiere };
export { create as lege };
export { environment as umfeld };
