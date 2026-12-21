// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Full-file proposals must retain the original commit parent. A stale change
// goes back for review. A current change must still publish all files at once.
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".proposal-check-"));
const out = join(dir, "proposals.mjs");

const mock = join(dir, "mock.mjs");
writeFileSync(
  mock,
  `globalThis.__repo ??= {};        // path to current SHA
globalThis.__publishedFiles ??= [];   // published files
globalThis.__row ??= null;       // last saved row

export const codeProposals = { id: "id", createdAt: "createdAt" };
export const db = {
  insert: () => ({ values: (v) => ({ returning: async () => [{ id: 1, ...v }] }) }),
  select: () => ({ from: () => ({ where: async () => [globalThis.__row], orderBy: () => ({ limit: async () => [] }) }) }),
  update: () => ({ set: (v) => ({ where: () => ({ returning: async () => {
    globalThis.__row = { ...globalThis.__row, ...v };
    return [globalThis.__row];
  } }) }) }),
};
export const desc = () => ({});
export const eq = () => ({});
export const and = eq, isNull = eq, lt = eq;
export const inArray = () => ({});
export const logger = { info() {}, warn() {}, error() {} };
export function selfBranch() { return "main"; }
export async function resolveGithubOwner() { return { owner: "fpissaip-source", repo: "Lukas_autonom" }; }
globalThis.__head ??= "head-commit";     // target branch head
globalThis.__trees ??= [];              // one tree per proposal
globalThis.__commits ??= [];             // new commits and their parents
globalThis.__branches ??= [];            // created references make changes visible
globalThis.__prs ??= [];
globalThis.__failOn ??= null;         // path fragment that should fail

export async function githubRequest(path, opts) {
  if (globalThis.__failOn && path.includes(globalThis.__failOn)) {
    throw new Error("Synthetic error");
  }

  // Use the Git Data API when applying a proposal.
  if (path.includes("/git/ref/heads/")) {
    return { object: { sha: globalThis.__head } };
  }
  if (path.includes("/git/commits/") && !opts) {
    return { tree: { sha: "tree-of-" + path.split("/git/commits/")[1] } };
  }
  if (path.endsWith("/git/trees") && opts?.method === "POST") {
    globalThis.__trees.push(opts.body);
    return { sha: "new-tree-" + globalThis.__trees.length };
  }
  if (path.endsWith("/git/commits") && opts?.method === "POST") {
    globalThis.__commits.push(opts.body);
    return { sha: "b".repeat(40), html_url: "https://example.test/c" };
  }
  if (path.endsWith("/git/refs") && opts?.method === "POST") {
    globalThis.__branches.push(opts.body.ref);
    // Count a write when the new reference makes it visible.
    for (const e of globalThis.__trees[globalThis.__trees.length - 1].tree) {
      globalThis.__publishedFiles.push(e.path);
    }
    return { ref: opts.body.ref, object: {sha:opts.body.sha,type:"commit"} };
  }
  if (path.endsWith("/pulls") && opts?.method === "POST") {
    globalThis.__prs.push(opts.body);
    const repo = {full_name:"fpissaip-source/Lukas_autonom"};
    return { html_url: "https://github.com/" + repo.full_name + "/pull/1",number:1,
      base:{ref:opts.body.base,repo},head:{ref:opts.body.head,sha:"b".repeat(40),repo}};
  }

  // Use the Contents API only to read the blob SHA.
  const fileName = decodeURIComponent(path.split("/contents/")[1]?.split("?")[0] ?? "");
  const sha = globalThis.__repo[fileName];
  if (!sha) throw Object.assign(new Error("not found"), {status:404});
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
      name: "mockn",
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
const check = (name, condition) => {
  if (!condition) {
    console.error(`FAIL ${name}`);
    errorValue++;
  }
};

const newProposal = async () => {
  const row = await createProposal({
    repo: "Lukas_autonom",
    title: "Enable sandbox",
    summary: "…",
    reasoning: "…",
    files: [{ path: "src/lib/lukas-brain.ts", content: "// proposed content before the new line" }],
  });
  globalThis.__row = { ...row, status: "pending" };
  return row;
};

// Case 1: The real case. File changes between proposal and adoption.
globalThis.__repo = { "src/lib/lukas-brain.ts": "original-sha" };
globalThis.__publishedFiles = [];
await newProposal();

check("the base SHA is retained when it is put on", globalThis.__row.files[0].baseSha === "original-sha");

globalThis.__repo["src/lib/lukas-brain.ts"] = "updated-sha";
const stale = await decideProposal(1, "accept");

check("An outdated proposal is NOT written", globalThis.__publishedFiles.length === 0);
check("It is not marked as adopted", stale.status !== "accepted");
check("but goes back to Lukas", stale.status === "revision");
check("with a reasonable justification", stale.comment?.includes("geändert"));
check("which names the file", stale.comment?.includes("lukas-brain.ts"));

// Case 2: Nothing has changed — then it MUST go through.
globalThis.__repo = { "src/lib/lukas-brain.ts": "original-sha" };
globalThis.__publishedFiles = [];
await newProposal();
const current = await decideProposal(1, "accept");

check("a current proposal is adopted", current.status === "accepted");
check("and really written", globalThis.__publishedFiles.includes("src/lib/lukas-brain.ts"));
check("As an Exactly One Commit", globalThis.__commits.length === 1);
check("on its own branch", globalThis.__branches[0] === "refs/heads/lukas/vorschlag-1");
check("with a pull request", globalThis.__prs.length === 1);
check("the pull request is linked to the confirmed branch", current.pullRequestUrl === "https://github.com/fpissaip-source/Lukas_autonom/pull/1");

// Case 3: New file that already exists.
globalThis.__repo = {};
globalThis.__publishedFiles = [];
const newValue = await createProposal({
  repo: "Lukas_autonom",
  title: "New file",
  summary: "…",
  reasoning: "…",
  files: [{ path: "src/lib/new.ts", content: "// new" }],
});
globalThis.__row = { ...newValue, status: "pending" };
check("a new file has a null base SHA", globalThis.__row.files[0].baseSha === null);

globalThis.__repo["src/lib/new.ts"] = "concurrent-creation";
const collision = await decideProposal(1, "accept");
check("A file created in the meantime is not overwritten", globalThis.__publishedFiles.length === 0);
check("And the reason is there", collision.comment?.includes("noch nicht"));

// Case 4: Partially outdated -> NOTHING is written.
globalThis.__repo = { "a.ts": "sha-a", "b.ts": "sha-b" };
globalThis.__publishedFiles = [];
const two = await createProposal({
  repo: "Lukas_autonom",
  title: "Two files",
  summary: "…",
  reasoning: "…",
  files: [
    { path: "a.ts", content: "// a" },
    { path: "b.ts", content: "// b" },
  ],
});
globalThis.__row = { ...two, status: "pending" };
globalThis.__repo["b.ts"] = "sha-b-changed";
await decideProposal(1, "accept");
check(
  "If a file is obsolete, it is not written (not half-state)",
  globalThis.__publishedFiles.length === 0,
);


// Movement of the target branch never changes the proposed parent.
globalThis.__repo = { "c.ts": "sha-c" };
globalThis.__publishedFiles = []; globalThis.__commits = []; globalThis.__branches = [];
globalThis.__prs = []; globalThis.__trees = [];
globalThis.__head = "original-base-commit";
const bound = await createProposal({
  repo: "Lukas_autonom", title: "Bound", summary: "…", reasoning: "…",
  files: [{ path: "c.ts", content: "// c" }],
});
globalThis.__row = { ...bound, status: "pending" };
check(
  "The basic commit is retained when created",
  globalThis.__row.baseCommit === "original-base-commit",
);

// The target branch continues to run, the file itself remains unaffected.
globalThis.__head = "subsequent-branch-commit";
await decideProposal(1, "accept");
check(
  "The commit is based on the basic commit, not on the head that has now moved on",
  globalThis.__commits[0]?.parents?.[0] === "original-base-commit",
);

// Unpublished tree and commit objects must not count as an accepted branch.
globalThis.__repo = { "d.ts": "sha-d", "e.ts": "sha-e" };
globalThis.__publishedFiles = []; globalThis.__commits = []; globalThis.__branches = [];
globalThis.__prs = []; globalThis.__trees = [];
globalThis.__head = "head-commit";
const twoFiles = await createProposal({
  repo: "Lukas_autonom", title: "Two", summary: "…", reasoning: "…",
  files: [{ path: "d.ts", content: "// d" }, { path: "e.ts", content: "// e" }],
});
globalThis.__row = { ...twoFiles, status: "pending" };

globalThis.__failOn = "/git/refs";   // The very step that makes you visible
const aborted = await decideProposal(1, "accept");
globalThis.__failOn = null;

check("a missing acknowledgement publishes no file in this fixture", globalThis.__publishedFiles.length === 0);
check("and no branch was created", globalThis.__branches.length === 0);
check("the proposal stays unconfirmed", aborted.status !== "accepted");

// Case 7: All files are in ONE tree, not several.
globalThis.__repo = { "f.ts": "sha-f", "g.ts": "sha-g", "h.ts": "sha-h" };
globalThis.__publishedFiles = []; globalThis.__commits = []; globalThis.__branches = [];
globalThis.__prs = []; globalThis.__trees = [];
const three = await createProposal({
  repo: "Lukas_autonom", title: "Three", summary: "…", reasoning: "…",
  files: [
    { path: "f.ts", content: "// f" },
    { path: "g.ts", content: "// g" },
    { path: "h.ts", content: "// h" },
  ],
});
globalThis.__row = { ...three, status: "pending" };
await decideProposal(1, "accept");
check("Three files make one tree", globalThis.__trees.length === 1);
check("with all three of the files in it", globalThis.__trees[0]?.tree?.length === 3);
check("and a commit", globalThis.__commits.length === 1);

if (errorValue > 0) process.exit(1);
console.log("PASS proposals, freshness, atomic publication and branch identity");
