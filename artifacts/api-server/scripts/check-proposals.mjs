// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that a proposal that was adopted does not implicitly overwrite anything. The real case:
 * Lukas's #3 proposal was written against an older state. Between proposal and adoption, a line came
 * into the same file. One proposal contains the FULL new file content — when it was accepted, the
 * line was gone. No one noticed, and "Anna agreed" was in fact "Anna consented to the last hour's
 * work being deleted." Both directions are counted: an outdated proposal must NOT go through, and an
 * actual proposal must go through, a block that also blocks the good would be just as broken.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".vorschlag-check-"));
const out = join(dir, "proposals.mjs");

const mock = join(dir, "attrappe.mjs");
writeFileSync(
  mock,
  `globalThis.__repo ??= {};        // Pfad -> aktuelle SHA
globalThis.__geschrieben ??= [];   // was tatsaechlich committet wurde
globalThis.__zeile ??= null;       // letzter DB-Stand

export const codeProposals = { id: "id", createdAt: "createdAt" };
export const db = {
  insert: () => ({ values: (v) => ({ returning: async () => [{ id: 1, ...v }] }) }),
  select: () => ({ from: () => ({ where: async () => [globalThis.__zeile], orderBy: () => ({ limit: async () => [] }) }) }),
  update: () => ({ set: (v) => ({ where: () => ({ returning: async () => {
    globalThis.__zeile = { ...globalThis.__zeile, ...v };
    return [globalThis.__zeile];
  } }) }) }),
};
export const desc = () => ({});
export const eq = () => ({});
export const inArray = () => ({});
export const logger = { info() {}, warn() {}, error() {} };
export function selfBranch() { return "main"; }
export async function resolveGithubOwner() { return { owner: "fpissaip-source", repo: "Lukas_autonom" }; }
globalThis.__kopf ??= "commit-kopf";     // Kopf-Commit des Zielbranches
globalThis.__baeume ??= [];              // erzeugte Baeume (je EIN Aufruf = alle Dateien)
globalThis.__commits ??= [];             // erzeugte Commits mit ihren Eltern
globalThis.__branches ??= [];            // angelegte Referenzen — erst DAS ist sichtbar
globalThis.__prs ??= [];
globalThis.__fehlerBei ??= null;         // Pfadfragment, bei dem die API scheitern soll

export async function githubRequest(pfad, opts) {
  if (globalThis.__fehlerBei && pfad.includes(globalThis.__fehlerBei)) {
    throw new Error("GitHub sagt nein (nachgestellt)");
  }

  // ── Git-Data-API: der Weg, den das Annehmen jetzt geht ──────────────────
  if (pfad.includes("/git/ref/heads/")) {
    return { object: { sha: globalThis.__kopf } };
  }
  if (pfad.includes("/git/commits/") && !opts) {
    return { tree: { sha: "baum-von-" + pfad.split("/git/commits/")[1] } };
  }
  if (pfad.endsWith("/git/trees") && opts?.method === "POST") {
    globalThis.__baeume.push(opts.body);
    return { sha: "baum-neu-" + globalThis.__baeume.length };
  }
  if (pfad.endsWith("/git/commits") && opts?.method === "POST") {
    globalThis.__commits.push(opts.body);
    return { sha: "commit-neu-" + globalThis.__commits.length, html_url: "https://example.test/c" };
  }
  if (pfad.endsWith("/git/refs") && opts?.method === "POST") {
    globalThis.__branches.push(opts.body.ref);
    // Erst mit der Referenz ist die Aenderung ueberhaupt sichtbar. Genau das
    // zaehlt dieser Test als "geschrieben".
    for (const e of globalThis.__baeume[globalThis.__baeume.length - 1].tree) {
      globalThis.__geschrieben.push(e.path);
    }
    return { ref: opts.body.ref };
  }
  if (pfad.endsWith("/pulls") && opts?.method === "POST") {
    globalThis.__prs.push(opts.body);
    return { html_url: "https://example.test/pr/1" };
  }

  // ── Contents-API: nur noch zum Lesen der Blob-SHA ───────────────────────
  const datei = decodeURIComponent(pfad.split("/contents/")[1]?.split("?")[0] ?? "");
  const sha = globalThis.__repo[datei];
  if (!sha) throw new Error("404");
  return { sha };
}
`,
);

await build({
  entryPoints: ["src/lib/proposals.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|github)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
});

const { createProposal, decideProposal } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const newProposal = async () => {
  const row = await createProposal({
    repo: "Lukas_autonom",
    title: "Sandbox nutzbar machen",
    summary: "…",
    reasoning: "…",
    files: [{ path: "src/lib/lukas-brain.ts", content: "// Lukas' Fassung, ohne die neue Zeile" }],
  });
  globalThis.__zeile = { ...row, status: "pending" };
  return row;
};

// Case 1: The real case. File changes between proposal and adoption.
globalThis.__repo = { "src/lib/lukas-brain.ts": "sha-alt" };
globalThis.__geschrieben = [];
await newProposal();

check("the base SHA is retained when it is put on", globalThis.__zeile.files[0].baseSha === "sha-alt");

globalThis.__repo["src/lib/lukas-brain.ts"] = "sha-inzwischen-geaendert";
const stale = await decideProposal(1, "accept");

check("An outdated proposal is NOT written", globalThis.__geschrieben.length === 0);
check("It is not marked as adopted", stale.status !== "accepted");
check("but goes back to Lukas", stale.status === "revision");
check("with a reasonable justification", stale.comment?.includes("geändert"));
check("which names the file", stale.comment?.includes("lukas-brain.ts"));

// Case 2: Nothing has changed — then it MUST go through.
globalThis.__repo = { "src/lib/lukas-brain.ts": "sha-alt" };
globalThis.__geschrieben = [];
await newProposal();
const current = await decideProposal(1, "accept");

check("a current proposal is adopted", current.status === "accepted");
check("and really written", globalThis.__geschrieben.includes("src/lib/lukas-brain.ts"));
check("As an Exactly One Commit", globalThis.__commits.length === 1);
check("on its own branch", globalThis.__branches[0] === "refs/heads/lukas/vorschlag-1");
check("with a pull request", globalThis.__prs.length === 1);

// Case 3: New file that already exists.
globalThis.__repo = {};
globalThis.__geschrieben = [];
const newValue = await createProposal({
  repo: "Lukas_autonom",
  title: "Neue Datei",
  summary: "…",
  reasoning: "…",
  files: [{ path: "src/lib/neu.ts", content: "// neu" }],
});
globalThis.__zeile = { ...newValue, status: "pending" };
check("for a new file, the base SHA is zero", globalThis.__zeile.files[0].baseSha === null);

globalThis.__repo["src/lib/neu.ts"] = "jemand-war-schneller";
const collision = await decideProposal(1, "accept");
check("A file created in the meantime is not overwritten", globalThis.__geschrieben.length === 0);
check("And the reason is there", collision.comment?.includes("noch nicht"));

// Case 4: Partially outdated -> NOTHING is written.
globalThis.__repo = { "a.ts": "sha-a", "b.ts": "sha-b" };
globalThis.__geschrieben = [];
const two = await createProposal({
  repo: "Lukas_autonom",
  title: "Zwei Dateien",
  summary: "…",
  reasoning: "…",
  files: [
    { path: "a.ts", content: "// a" },
    { path: "b.ts", content: "// b" },
  ],
});
globalThis.__zeile = { ...two, status: "pending" };
globalThis.__repo["b.ts"] = "sha-b-geaendert";
await decideProposal(1, "accept");
check(
  "If a file is obsolete, it is not written (not half-state)",
  globalThis.__geschrieben.length === 0,
);


// Case 5: The parent is the BASIC COMMIT, not the current head. This was the open window: checked
// against the base, written against the current state. Now the commit is hanging on the exact stand
// Lukas had in front of him – if the target branch continues, the pull request reports the conflict
// instead of running over it.
globalThis.__repo = { "c.ts": "sha-c" };
globalThis.__geschrieben = []; globalThis.__commits = []; globalThis.__branches = [];
globalThis.__prs = []; globalThis.__baeume = [];
globalThis.__kopf = "commit-zum-zeitpunkt-des-vorschlags";
const bound = await createProposal({
  repo: "Lukas_autonom", title: "Gebunden", summary: "…", reasoning: "…",
  files: [{ path: "c.ts", content: "// c" }],
});
globalThis.__zeile = { ...bound, status: "pending" };
check(
  "The basic commit is retained when created",
  globalThis.__zeile.baseCommit === "commit-zum-zeitpunkt-des-vorschlags",
);

// The target branch continues to run, the file itself remains unaffected.
globalThis.__kopf = "commit-inzwischen-weitergelaufen";
await decideProposal(1, "accept");
check(
  "The commit is based on the basic commit, not on the head that has now moved on",
  globalThis.__commits[0]?.parents?.[0] === "commit-zum-zeitpunkt-des-vorschlags",
);

// Case 6: If the API fails in the middle of it, NOTHING becomes visible. — Before that, each file
// wrote its own commit: if the second one failed, the first one was already in it, and the
// repository was in a state that no one had decided. Now, tree and commit don’t hang on any branch
// until the reference is there — if it breaks off before it, nothing happened.
globalThis.__repo = { "d.ts": "sha-d", "e.ts": "sha-e" };
globalThis.__geschrieben = []; globalThis.__commits = []; globalThis.__branches = [];
globalThis.__prs = []; globalThis.__baeume = [];
globalThis.__kopf = "commit-kopf";
const twoFiles = await createProposal({
  repo: "Lukas_autonom", title: "Zwei", summary: "…", reasoning: "…",
  files: [{ path: "d.ts", content: "// d" }, { path: "e.ts", content: "// e" }],
});
globalThis.__zeile = { ...twoFiles, status: "pending" };

globalThis.__fehlerBei = "/git/refs";   // The very step that makes you visible
const aborted = await decideProposal(1, "accept");
globalThis.__fehlerBei = null;

check("If the file is not visible, the file is", globalThis.__geschrieben.length === 0);
check("and no branch was created", globalThis.__branches.length === 0);
check("the proposal is not considered to have been accepted;", aborted.status !== "accepted");

// Case 7: All files are in ONE tree, not several.
globalThis.__repo = { "f.ts": "sha-f", "g.ts": "sha-g", "h.ts": "sha-h" };
globalThis.__geschrieben = []; globalThis.__commits = []; globalThis.__branches = [];
globalThis.__prs = []; globalThis.__baeume = [];
const three = await createProposal({
  repo: "Lukas_autonom", title: "Drei", summary: "…", reasoning: "…",
  files: [
    { path: "f.ts", content: "// f" },
    { path: "g.ts", content: "// g" },
    { path: "h.ts", content: "// h" },
  ],
});
globalThis.__zeile = { ...three, status: "pending" };
await decideProposal(1, "accept");
check("Three files make one tree", globalThis.__baeume.length === 1);
check("with all three of the files in it", globalThis.__baeume[0]?.tree?.length === 3);
check("and a commit", globalThis.__commits.length === 1);

if (errorValue > 0) process.exit(1);
console.log("OK — Suggestions: outdated ones are sent back, current ones are taken over, never half a stand.");
