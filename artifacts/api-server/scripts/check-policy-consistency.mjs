// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readLocalizedSource } from "./localized-source.mjs";
// Approval hints must reflect the effective permission at the time of use.
// A fixed promise in a tool description would survive a configuration change.
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".policy-check-"));
const out = join(dir, "policy.mjs");
const mock = join(dir, "fixture.mjs");

writeFileSync(
  mock,
  `export const approvals = {};
export const db = { select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [] }) }) }) }) };
export const and = () => ({});
export const eq = () => ({});
export const gt = () => ({});
export const desc = () => ({});
export const sql = () => ({});
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
// Use the default container runtime and switch backends in the fixture.
globalThis.__isolated = true;
export const isIsolatedBackend = () => globalThis.__isolated;
export const isLinkFromEmail = () => false;
`,
);

await build({
  entryPoints: ["src/lib/policy.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "fixtures",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|code-sandbox|email)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
});

const { riskFor, needsApproval, policyHinweis: policyHint } = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (label, condition) => {
  if (!condition) {
    console.error(`FAIL  ${label}`);
    errorValue++;
  }
};

// Resolve the German catalogue before checking its approval language.
const source = readLocalizedSource("src/lib/lukas-tool-catalog.ts");
const tools = [];
for (const m of source.matchAll(/name:\s*"([a-z0-9_]+)",\s*\n\s*description:\s*\n?\s*("(?:[^"\\]|\\.)*")/g)) {
  tools.push({ name: m[1], description: JSON.parse(m[2]) });
}
check(`Expected at least 25 tools, found ${tools.length}`, tools.length >= 25);

// Checks
const commitment = /freigabe|freigeben|genehmig|erlaubnis|zustimmung|braucht (?:\{\{betreibers\}\}|\p{L}+s) ok/iu;
for (const w of tools) {
  check(
    `"${w.name}" must leave approval guidance to the policy layer`,
    !commitment.test(w.description),
  );
}

// Compare generated descriptions to the actual risk tier.
for (const w of tools) {
  const tier = riskFor(w.name);
  const hint = policyHint(w.name);
  if (needsApproval(tier)) {
    check(`"${w.name}" at ${tier} must state that approval is required`, commitment.test(hint));
  } else {
    check(`"${w.name}" at ${tier} must not promise a separate approval`, hint === "");
  }
}

// Keep both directions of the deployed policy covered.
delete process.env.LUKAS_HOST_APPROVAL;
check("Missing host setting defaults to R3", riskFor("execute_on_host") === "R3");
check("The model sees the default host restriction", commitment.test(policyHint("execute_on_host")));
process.env.LUKAS_HOST_APPROVAL = "true";
check("Explicit host approval is R3", riskFor("execute_on_host") === "R3");
check("The model sees the new tier immediately", commitment.test(policyHint("execute_on_host")));
delete process.env.LUKAS_HOST_APPROVAL;
globalThis.__isolated = true;
check("Isolated commands use R1", riskFor("execute_command") === "R1");
globalThis.__isolated = false;
process.env.LUKAS_HOST_APPROVAL = "true";
check("Direct commands follow the host setting", riskFor("execute_command") === "R3");
delete process.env.LUKAS_HOST_APPROVAL;
check("Both tools follow the switch back", riskFor("execute_command") === riskFor("execute_on_host"));
globalThis.__isolated = true;

// No environment setting may lower a host command to sandbox privileges.
check("Calls require review even for a saved number", riskFor("ruf_an") === "R2");
check("Scheduled callbacks require review", riskFor("plane_rueckruf") === "R2");
for (const [value, expected] of [
  ["false", "R3"], [" False ", "R3"], ["true", "R3"], [" TRUE ", "R3"],
  ["", "R3"], ["  ", "R3"], ["1", "R3"], ["treu", "R3"], ["yes", "R3"],
]) {
  process.env.LUKAS_HOST_APPROVAL = value;
  for (const isolated of [false, true]) {
    globalThis.__isolated = isolated;
    for (const tool of ["execute_on_host", "execute_command"]) {
      const tier = isolated && tool === "execute_command" ? "R1" : expected;
      const label = `${tool} with ${JSON.stringify(value)}, isolated=${isolated}`;
      check(label + " uses " + tier, riskFor(tool) === tier);
      check(label + " gives the corresponding hint", commitment.test(policyHint(tool)) === (tier === "R3"));
    }
  }
}
delete process.env.LUKAS_HOST_APPROVAL;
for (const value of ["true", "false"]) {
  process.env.LUKAS_EMAIL_APPROVAL = value;
  check("Mail always uses the R2 gate", riskFor("email_send") === "R2");
}
delete process.env.LUKAS_EMAIL_APPROVAL;

// Unknown remains fail closed
check("An unknown tool is R2", riskFor("unknown_example_tool") === "R2");
check("Unknown tools advertise the approval gate", commitment.test(policyHint("unknown_example_tool")));

// Check the public architecture guide against the documented default.
const docs = readFileSync(join(process.cwd(), "..", "..", "docs", "architecture-decisions.md"), "utf-8");
const hostCommitment = /`execute_on_host`[^\n]*\n?[^\n]*Jeder einzelne Befehl braucht (?:\{\{BETREIBERS\}\}|\p{L}+s) Freigabe/u;
check(
  "Documentation must account for the configured host tier",
  needsApproval(riskFor("execute_on_host")) || !hostCommitment.test(docs) && !/`execute_on_host`[^.\n]*\b(?:always requires approval|requires approval for every command)\b/i.test(docs),
);

if (errorValue > 0) process.exit(1);
console.log(
  `PASS  ${tools.length} tool descriptions, approval hints and host settings agree.`,
);
