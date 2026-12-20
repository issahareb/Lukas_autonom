// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that the same memory is not twice in the prompt, the system prompt carries the ten most
 * important and the ten most recent memories, and the search next to it provided the same lines a
 * second time — in a different format, so it never caught your eye when reading. Twice is not only
 * expensive, but a memory mentioned twice is more important to a model than a memory mentioned once,
 * so the repetition has also shifted the weight, which is why it is not enough to treat it as a cost
 * issue. And the second half, without which the protection would be a deterioration: the places that
 * have become free are AFTER-FULLED. If you only delete, you may leave five of eight hits left –
 * then the search is punished for any memory that was already important enough.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".entdopp-check-"));
const out = join(dir, "m.mjs");
const mock = join(dir, "a.mjs");

/*
 * searchMemory is replaced, not replicated: it checks the undoubling, not the search.
 */
writeFileSync(
  mock,
  `export const db = new Proxy({}, { get: () => () => ({}) });
export default new Proxy({}, { get: () => () => ({}) });
export const logger = { info(){},warn(){},error(){},debug(){} };
export const memoriesTable = {}; export const claimsTable = {}; export const episodesTable = {};
export const conversations = {}; export const messages = {}; export const memActionsTable = {};
export const knownAgentsTable = {}; export const strategiesTable = {}; export const goalsTable = {};
export const diaryTable = {}; export const pool = { query: async () => ({ rows: [] }) };
export const eq = () => ({}); export const ne = () => ({}); export const and = () => ({});
export const or = () => ({}); export const desc = () => ({}); export const asc = () => ({});
export const gte = () => ({}); export const lte = () => ({}); export const sql = () => ({});
export const inArray = () => ({}); export const ilike = () => ({}); export const isNull = () => ({});
export const graphTreffer = async () => ({ einstieg: [], treffer: [] });
export const knotenFuer = async () => [];
export const erinnerungenZuKnoten = async () => [];
export const episodenZuIds = async () => [];
`,
);

await build({
  entryPoints: ["src/lib/memory-retrieval.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "a",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|memory-graph|brain)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
}).catch((e) => {
  console.error("Bundle failed:", String(e.message).slice(0, 300));
  process.exit(1);
});

const mod = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};

/*
 * The search is replaced by the outside, and that's because memoryContext is called without it via
 * the module — and that wiring is what you want to check.
 */
const allHits = Array.from({ length: 20 }, (_, i) => ({
  kind: "memory",
  id: i + 1,
  text: `[Erinnerung|fakt] Erinnerung Nummer ${i + 1}`,
  score: 1 - i / 100,
}));

const { waehleOhneDoppel: chooseWithoutDuplicate } = mod;

// What is already in the prompt does not come again — ÷ Edelstein
{
  const alreadyPresent = new Set([1, 2, 3]);
  // As many as memoryContextWithout fetching: limit + size of the exclusion amount.
  const fetched = allHits.slice(0, 8 + alreadyPresent.size);
  const remaining = chooseWithoutDuplicate(fetched, 8, alreadyPresent);

  check("The doubles fly out", remaining.every((h) => !alreadyPresent.has(h.id)));
  check("And yet, eight remain.", remaining.length === 8);
  check("refilled from the rear", remaining[remaining.length - 1].id === 11);
}

// ── 2. Ohne Überschneidung ändert sich nichts ───────────────────────────
{
  const remaining = chooseWithoutDuplicate(allHits.slice(0, 8), 8, new Set([99]));
  check("Without doubles, the same eight remain.", remaining.length === 8 && remaining[0].id === 1);
}

// Only memories are compared — • ÷ Strategie
/*
 * An episode with id 3 is NOT the memory with id 3. If you just compare the number, you throw away
 * the right thing, and it goes unnoticed: it's just something missing, it's nothing wrong.
 */
{
  const mixed = [
    { kind: "memory", id: 3, text: "Erinnerung 3", score: 1 },
    { kind: "episode", id: 3, text: "Episode 3", score: 0.9 },
    { kind: "claim", id: 3, text: "Behauptung 3", score: 0.8 },
    { kind: "graph", id: 3, text: "Knoten 3", score: 0.7 },
  ];
  const remaining = chooseWithoutDuplicate(mixed, 8, new Set([3]));
  check("The Memory 3 flies out", !remaining.some((h) => h.kind === "memory"));
  check("Episode 3 remains", remaining.some((h) => h.kind === "episode"));
  check("Claim 3 also", remaining.some((h) => h.kind === "claim"));
  check("and the graph node 3 as well", remaining.some((h) => h.kind === "graph"));
  check("So we're left with three out of four.", remaining.length === 3);
}

// 3b. The refill really has to refill
/*
 * The counter-test to this is that if you only get as much as you want to show, you have too little
 * after striking.
 */
{
  const knapp = chooseWithoutDuplicate(allHits.slice(0, 8), 8, new Set([1, 2, 3]));
  check(
    "aus knapp geholten acht bleiben nach dem Streichen nur fünf — deshalb wird breiter geholt",
    knapp.length === 5,
  );
}

// 3c. It's really getting broader
/*
 * This can not be checked on the pure selection - she already gets the hits ready. So the source
 * code, and this is expressly so: it is the weaker kind of test, but the alternative would be to
 * replicate half the search, including embedments and graph, just to confirm a number. Without this
 * line, the counter-rehearsal "do not get wider" grunted through.
 */
{
  const mrSource = await import("node:fs").then((fs) =>
    fs.readFileSync("src/lib/memory-retrieval.ts", "utf8"),
  );
  check(
    "memoryContextOhne holt limit + Ausschlussmenge, nicht nur limit",
    /searchMemory\(query,\s*limit \+ except\.size\)/.test(mrSource),
  );
}

// The function exists at all and it is wired
check("memoryContextWithout being exported", typeof mod.memoryContextOhne === "function");
check("The selection is verifiable by itself.", typeof chooseWithoutDuplicate === "function");
check("memoryContextFor remains for other callers", typeof mod.memoryContextFor === "function");

const source = await import("node:fs").then((fs) =>
  fs.readFileSync("src/lib/system-prompt.ts", "utf8"),
);
check(
  "The system prompt uses the duplicate version",
  source.includes("memoryContextWithout"),
);
check(
  "No second blanket source for important/new memories",
  !/importantMemories|recentMemories|from\(memoriesTable\)/.test(source),
);
check(
  "The old, duplicate version is no longer called up there",
  !/memoryContextFor\(userQuery/.test(source),
);

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Dedouble: nothing is twice in the prompt, the places are refilled, IDs only compared per table.",
);
