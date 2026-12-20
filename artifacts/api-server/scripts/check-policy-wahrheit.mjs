// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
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
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|code-sandbox|email)$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { riskFor, needsApproval, policyHinweis } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

// The descriptions from the source — — — — —— – – –— – – — —
const quelle = readFileSync(join(process.cwd(), "src/lib/lukas-tools-katalog.ts"), "utf-8");
const werkzeuge = [];
for (const m of quelle.matchAll(/name:\s*"([a-z0-9_]+)",\s*\n\s*description:\s*\n?\s*("(?:[^"\\]|\\.)*")/g)) {
  werkzeuge.push({ name: m[1], beschreibung: JSON.parse(m[2]) });
}
pruefe(`die Werkzeuge werden gefunden (gefunden: ${werkzeuge.length})`, werkzeuge.length >= 25);

// Edelstein konzept — Wafer
const zusage = /freigabe|freigeben|genehmig|erlaubnis|zustimmung|braucht (?:\{\{betreibers\}\}|\p{L}+s) ok/iu;
for (const w of werkzeuge) {
  pruefe(
    `"${w.name}" verspricht keine Freigabe von Hand (das erzeugt policyHinweis)`,
    !zusage.test(w.beschreibung),
  );
}

// The set produced matches the level — — - -
for (const w of werkzeuge) {
  const stufe = riskFor(w.name);
  const hinweis = policyHinweis(w.name);
  if (needsApproval(stufe)) {
    pruefe(`"${w.name}" ist ${stufe} — Lukas erfährt von der Freigabe`, zusage.test(hinweis));
  } else {
    pruefe(`"${w.name}" ist ${stufe} — es wird ihm keine Freigabe versprochen`, hinweis === "");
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
pruefe("Without a switch, the host is R1 — Anna's decision", riskFor("execute_on_host") === "R1");
pruefe("and Luke is not promised any approval", policyHinweis("execute_on_host") === "");

process.env.LUKAS_HOST_APPROVAL = "true";
pruefe("The switch is the host R3.", riskFor("execute_on_host") === "R3");
pruefe("And Luke finds out at the same moment", zusage.test(policyHinweis("execute_on_host")));
delete process.env.LUKAS_HOST_APPROVAL;

// Isolation from Host — also called execute_command —
globalThis.__isoliert = true;
pruefe("In the container is execute_command R1", riskFor("execute_command") === "R1");
globalThis.__isoliert = false;
/*
 * Now, the AN switch is checked, and that's not a detail: if it's out, the host and the container
 * are both R1, then a comparison of the two looks right, even if the fork isn't working.
 */
process.env.LUKAS_HOST_APPROVAL = "true";
pruefe(
  "without a container, execute_command is the same as a host command",
  riskFor("execute_command") === "R3",
);
delete process.env.LUKAS_HOST_APPROVAL;
pruefe(
  "And follow the switch down.",
  riskFor("execute_command") === riskFor("execute_on_host"),
);
globalThis.__isoliert = true;

// Unknown remains fail closed Strategie — — Edelstein Edelstein
pruefe("An unknown tool is R2", riskFor("irgendwas_neues") === "R2");
pruefe("and is declared as a release subject", zusage.test(policyHinweis("irgendwas_neues")));

// No second truth claim in the documentary — — — The architectural documentary may name the stage,
// but may not claim that every single host command needs approval as long as the policy does not
// provide it.
const doku = readFileSync(join(process.cwd(), "..", "..", "docs", "architektur-entscheidungen.md"), "utf-8");
const hostZusage = /`execute_on_host`[^\n]*\n?[^\n]*Jeder einzelne Befehl braucht (?:\{\{BETREIBERS\}\}|\p{L}+s) Freigabe/u;
pruefe(
  "the architecture documentary does not claim any approval obligation, which does not exist",
  needsApproval(riskFor("execute_on_host")) || !hostZusage.test(doku),
);

if (fehler > 0) process.exit(1);
console.log(
  `OK — Policy-Wahrheit: ${werkzeuge.length} Werkzeuge, keine handgeschriebene Zusage, jeder Hinweis stimmt mit seiner Stufe überein.`,
);
