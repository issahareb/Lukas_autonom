// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readLocalizedSource } from "./localized-source.mjs";
/*
 * Is Lukas telling the truth about his own limits? The reason was a real find: the description of
 * execute_on_host said "every single order needs Anna's approval" — while policy.ts next to it said
 * R1, so none at all. The same claim was made in a commentary and in the architectural documentary,
 * three texts, one reality, and it didn't match any of them, and that's more dangerous than an
 * obsolete documentary: an obsolescent documentary is read by a human being. An outdated tool
 * description reads the MODELL — and then counts on a network that is not spanned, so two
 * invariants, both machine-like: 1. The set is generated from the rating (policynote) and thus can
 * no longer become obsolete. 2. What is generated must fit the rating — even if a switch changes the
 * stage at runtime (LUKAS_HOST_APPROVAL).
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".policy-check-"));
const out = join(dir, "policy.mjs");
const mock = join(dir, "attrappe.mjs");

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
// Der Container-Weg ist die Standard-Ausfuehrungsumgebung; ueber die Attrappe
// laesst sich beides durchspielen.
globalThis.__isoliert = true;
export const isIsolatedBackend = () => globalThis.__isoliert;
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
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|code-sandbox|email)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
});

const { riskFor, needsApproval, policyHinweis: policyHint } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

// The descriptions from the source — — — — —— – – –— – – — —
const source = readLocalizedSource("src/lib/lukas-tool-catalog.ts");
const tools = [];
for (const m of source.matchAll(/name:\s*"([a-z0-9_]+)",\s*\n\s*description:\s*\n?\s*("(?:[^"\\]|\\.)*")/g)) {
  tools.push({ name: m[1], beschreibung: JSON.parse(m[2]) });
}
check(`die Werkzeuge werden gefunden (gefunden: ${tools.length})`, tools.length >= 25);

// Checks
const commitment = /freigabe|freigeben|genehmig|erlaubnis|zustimmung|braucht (?:\{\{betreibers\}\}|\p{L}+s) ok/iu;
for (const w of tools) {
  check(
    `"${w.name}" verspricht keine Freigabe von Hand (das erzeugt policyHinweis)`,
    !commitment.test(w.beschreibung),
  );
}

// The set produced matches the level — — - -
for (const w of tools) {
  const tier = riskFor(w.name);
  const hint = policyHint(w.name);
  if (needsApproval(tier)) {
    check(`"${w.name}" ist ${tier} — Lukas erfährt von der Freigabe`, commitment.test(hint));
  } else {
    check(`"${w.name}" ist ${tier} — es wird ihm keine Freigabe versprochen`, hint === "");
  }
}

// The switch acts in both directions
/*
 * Without configuration, the host is R1 — Anna’s decision: the droplet is empty, belongs to him, and
 * Lukas has root there anyway. This line stood the other way around for the duration of a commit,
 * because an external evaluation recommended it. That was wrong and turned back; she is standing
 * here as a pen so that it does not happen again in silence.
 */
delete process.env.LUKAS_HOST_APPROVAL;
check("Without a switch, the host is R1 — Anna's decision", riskFor("execute_on_host") === "R1");
check("and Luke is not promised any approval", policyHint("execute_on_host") === "");

process.env.LUKAS_HOST_APPROVAL = "true";
check("The switch is the host R3.", riskFor("execute_on_host") === "R3");
check("And Luke finds out at the same moment", commitment.test(policyHint("execute_on_host")));
delete process.env.LUKAS_HOST_APPROVAL;

// Isolation from Host — also called execute_command —
globalThis.__isoliert = true;
check("In the container is execute_command R1", riskFor("execute_command") === "R1");
globalThis.__isoliert = false;
/*
 * Now, the AN switch is checked, and that's not a detail: if it's out, the host and the container
 * are both R1, then a comparison of the two looks right, even if the fork isn't working.
 */
process.env.LUKAS_HOST_APPROVAL = "true";
check(
  "without a container, execute_command is the same as a host command",
  riskFor("execute_command") === "R3",
);
delete process.env.LUKAS_HOST_APPROVAL;
check(
  "And follow the switch down.",
  riskFor("execute_command") === riskFor("execute_on_host"),
);
globalThis.__isoliert = true;

// Unknown remains fail closed
check("An unknown tool is R2", riskFor("irgendwas_neues") === "R2");
check("and is declared as a release subject", commitment.test(policyHint("irgendwas_neues")));

// No second truth claim in the documentary — — — The architectural documentary may name the stage,
// but may not claim that every single host command needs approval as long as the policy does not
// provide it.
const docs = readFileSync(join(process.cwd(), "..", "..", "docs", "architecture-decisions.md"), "utf-8");
const hostCommitment = /`execute_on_host`[^\n]*\n?[^\n]*Jeder einzelne Befehl braucht (?:\{\{BETREIBERS\}\}|\p{L}+s) Freigabe/u;
check(
  "the architecture documentary does not claim any approval obligation, which does not exist",
  needsApproval(riskFor("execute_on_host")) || !hostCommitment.test(docs) && !/`execute_on_host`[^.\n]*\b(?:always requires approval|requires approval for every command)\b/i.test(docs),
);

if (errorValue > 0) process.exit(1);
console.log(
  `OK — Policy-Wahrheit: ${tools.length} Werkzeuge, keine handgeschriebene Zusage, jeder Hinweis stimmt mit seiner Stufe überein.`,
);
