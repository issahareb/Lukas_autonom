// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the order release — and most importantly, its limits. DER ANLASS: Anna commissions a film of
 * six clips. Each tool call created its own request in the dashboard. Six clicks for a decision he
 * made once — and then after the third, no one clicks carefully, just quickly. A permit you put away
 * is no longer an audit. THIS IS AN EXTENSION, and therefore the BORDERS are the real thing here.
 * Every one, if removed, would make a carte blanche out of a relief: 1 NEVER R3. Money, access data,
 * irreversible remain individual. 2 ONLY with entertainment. A chat permit may not cover an
 * autonomous run at three o'clock at night — there is no conversationId. 3. ONLY the same tool.
 * "Yes, generate the clips" is not permission to send mail. 4. ONLY same conversation. 5. Counted
 * and limited.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".auftrag-check-"));
const out = join(dir, "p.mjs");
const attrappe = join(dir, "a.mjs");

/*
 * The dummy is the rows of the approval table — and the conditions on which the whole thing is
 * based. An update ... where without real filters would be worthless here: the limits ARE the
 * filters.
 */
writeFileSync(
  attrappe,
  `const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const approvals = t("approvals");
export const eq = (f, w) => (z) => z[f] === w;
export const gt = (f, w) => (z) => {
  const a = z[f], b = w;
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() > new Date(b).getTime();
  return a > b;
};
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const desc = () => ({});
export const sql = (teile, ...werte) => ({ __minusEins: true });
export const logger = { info(){}, warn(){}, error(){}, debug(){} };
export const isIsolatedBackend = () => true;
export const isLinkFromEmail = () => false;

globalThis.__zeilen = [];
let id = 100;
export const db = {
  select: () => ({ from: () => {
    const bau = (bed) => ({
      where: (b) => bau(b),
      orderBy: () => bau(bed),
      limit: async () => globalThis.__zeilen.filter((z) => (bed ? bed(z) : true)),
      then: (r, j) => Promise.resolve(globalThis.__zeilen.filter((z) => (bed ? bed(z) : true))).then(r, j),
    });
    return bau(null);
  } }),
  update: () => ({ set: (werte) => ({ where: (bed) => ({ returning: async () => {
    const treffer = globalThis.__zeilen.filter(bed);
    if (treffer.length === 0) return [];
    const z = treffer[0];
    const vorher = { ...z };
    for (const [k, v] of Object.entries(werte)) {
      z[k] = v && v.__minusEins ? vorher[k] - 1 : v;
    }
    return [{ ...vorher, ...z }];
  } }) }) }),
  insert: () => ({ values: (v) => ({ returning: async () => {
    const z = { id: ++id, createdAt: new Date(), decidedAt: null, geltung: "einmal", verbleibend: 0, ...v };
    globalThis.__zeilen.push(z);
    return [z];
  } }) }),
};`,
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
      name: "a",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|email|code-sandbox)$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
}).catch((e) => {
  console.error("Bundle failed:", String(e.message).slice(0, 400));
  process.exit(1);
});

const { checkPolicy, setMcpRiskTiers } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) { console.error(`FEHLER: ${was}`); fehler++; }
};

// Higgsfield as MCP server, on R2 — the normal case.
setMcpRiskTiers([{ slug: "higgsfield", riskTier: "R2" }]);
const WZ = "mcp__higgsfield__generate_video";
const spaeter = () => new Date(Date.now() + 30 * 60 * 1000);

const auftrag = (opts = {}) => ({
  id: 1,
  conversationId: 7,
  tool: WZ,
  riskTier: "R2",
  argumentsHash: "egal",
  argumentsPreview: "",
  status: "allowed",
  geltung: "auftrag",
  verbleibend: 25,
  createdAt: new Date(),
  decidedAt: new Date(),
  expiresAt: spaeter(),
  ...opts,
});

// 1 A contract release covers further calls • ÷ konzept struktur -
globalThis.__zeilen = [auftrag()];
{
  const a = await checkPolicy(WZ, { prompt: "Clip 1" }, 7);
  const b = await checkPolicy(WZ, { prompt: "Clip 2 — ganz andere Argumente" }, 7);
  const c = await checkPolicy(WZ, { prompt: "Clip 3" }, 7);
  pruefe("The first clip is running", a.allow === true);
  pruefe("The second also — WITHOUT a new question", b.allow === true);
  pruefe("And the third as well", c.allow === true);
  pruefe("No new request has been made", globalThis.__zeilen.length === 1);
  pruefe("And every call is counted.", globalThis.__zeilen[0].verbleibend === 22);
}

// 2. R3 is excluded Strategie Edelstein • — – ÷
/*
 * Money, access data and the irreversible remain individual decisions – even if an order release is
 * not complete.
 */
globalThis.__zeilen = [auftrag({ tool: "execute_on_host", riskTier: "R3" })];
process.env.LUKAS_HOST_APPROVAL = "true";
{
  const e = await checkPolicy("execute_on_host", { command: "rm -rf /" }, 7);
  pruefe("R3 is NOT covered by an order release", e.allow === false);
}
delete process.env.LUKAS_HOST_APPROVAL;

// Without entertainment, it never takes hold.
/*
 * The autonomous run has no conversationId. A permit that Anna has given in the chat must not cover
 * anything there - otherwise works at three o'clock something with a permit that was intended for a
 * conversation in the afternoon.
 */
globalThis.__zeilen = [auftrag({ conversationId: null })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, undefined);
  pruefe("without maintenance, the order release does not apply", e.allow === false);
}

// Just the same tool, just the same entertainment
globalThis.__zeilen = [auftrag()];
{
  const anderesWerkzeug = await checkPolicy("email_send", { an: "x@y.de" }, 7);
  pruefe(
    "eine Freigabe für Clips erlaubt KEINE Mails",
    anderesWerkzeug.allow === false,
  );
}
globalThis.__zeilen = [auftrag()];
{
  const andereUnterhaltung = await checkPolicy(WZ, { prompt: "Clip" }, 999);
  pruefe(
    "und sie gilt nicht in einer anderen Unterhaltung",
    andereUnterhaltung.allow === false,
  );
}

// Depleted is depleted Strategie Strategie • •
globalThis.__zeilen = [auftrag({ verbleibend: 0 })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, 7);
  pruefe("If there are 0 remaining calls, then ask again", e.allow === false);
}

// Strategie Fähigkeiten Edelstein Modell — konzept –
globalThis.__zeilen = [auftrag({ expiresAt: new Date(Date.now() - 1000) })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, 7);
  pruefe("an expired order release no longer applies", e.allow === false);
}

// A one-time release will NOT become a release order —
/*
 * If you pressed "Allow," you allowed that one call, and if you quietly released the order, the
 * difference between the two buttons would be meaningless.
 */
globalThis.__zeilen = [auftrag({ geltung: "einmal", argumentsHash: "passt-nicht" })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, 7);
  pruefe(
    "eine Einmalfreigabe deckt keine anderen Argumente",
    e.allow === false,
  );
}

// Consent in chat applies to MCP — and to the order —
/*
 * Before, email_send was the only tool where "yes, do" in chat replaces dashboard approval. For a
 * job like "generier six clips" is exactly the right form: Anna's own unchanged text.
 */
globalThis.__zeilen = [
  auftrag({ status: "pending", geltung: "einmal", verbleibend: 0, argumentsHash: null }),
];
{
  // The hash must fit the arguments – therefore, first request.
  globalThis.__zeilen = [];
  const erst = await checkPolicy(WZ, { prompt: "Clip 1" }, 7);
  pruefe("The first time, they are asked", erst.allow === false && erst.approvalId);

  const dann = await checkPolicy(WZ, { prompt: "Clip 1" }, 7, "Ja, mach");
  pruefe("Anna's 'Yes, do' in chat is free", dann.allow === true);

  const zeile = globalThis.__zeilen[0];
  pruefe("and from this becomes a CONTRACT release", zeile.geltung === "auftrag");
  pruefe("which is immediately consumed", zeile.verbleibend === 24);

  const weiter = await checkPolicy(WZ, { prompt: "Clip 2 — anderer Text" }, 7);
  pruefe("Next Clip is Without a New Question", weiter.allow === true);
}

// A "no" in the chat does not release anything ÷ Strategie Strategie
globalThis.__zeilen = [];
{
  await checkPolicy(WZ, { prompt: "Clip X" }, 7);
  const nein = await checkPolicy(WZ, { prompt: "Clip X" }, 7, "Nein, lieber noch nicht");
  pruefe("A 'no' does not release", nein.allow === false);
  pruefe("and does not make it a release of orders", globalThis.__zeilen[0].geltung === "einmal");
}

// ── 10. Bei E-Mail bleibt "ja, schick ab" eine EINZELfreigabe ───────────
/*
 * The difference that check-consent.mjs caught on the first attempt: "Yes, send off" means THE draft
 * that Anna just read - not every mail of the next half hour. A mail is gone once it is gone, and it
 * ends up with a third party; a clip costs credits and is then in his own account.
 */
globalThis.__zeilen = [];
{
  const erst = await checkPolicy("email_send", { an: "kunde@x.de", text: "Angebot" }, 7);
  pruefe("The mail is first requested", erst.allow === false);

  const dann = await checkPolicy(
    "email_send",
    { an: "kunde@x.de", text: "Angebot" },
    7,
    "Ja, schick ab",
  );
  pruefe("Anna's 'Yes, send it off' releases her", dann.allow === true);
  pruefe(
    "aber daraus wird KEINE Auftragsfreigabe",
    globalThis.__zeilen[0].geltung === "einmal",
  );
  pruefe("it is consumed", globalThis.__zeilen[0].status === "used");

  const zweite = await checkPolicy("email_send", { an: "anderer@x.de", text: "Noch was" }, 7);
  pruefe("The next mail is requested again", zweite.allow === false);
}

// A dispatcher is not a named tool. Its next call could involve an entirely
// different service. Even old batch grants must fail on this path.
globalThis.__zeilen = [];
{
  const input = { server: "higgsfield", tool: "generate_video", args: { prompt: "Clip A" } };
  const one = await checkPolicy("mcp_call", input, 7);
  pruefe("dispatcher asks before use", !one.allow);
  const yes = await checkPolicy("mcp_call", input, 7, "Ja");
  pruefe("dispatcher confirmation can be redeemed once", yes.allow && globalThis.__zeilen[0].status === "used");
  pruefe("another tool requires another approval", !(await checkPolicy("mcp_call", { ...input, tool:"publish_video" }, 7)).allow);
  const hash = globalThis.__zeilen[0].argumentsHash;
  globalThis.__zeilen = [auftrag({tool:"mcp_call",argumentsHash:hash})];
  pruefe("legacy dispatcher batches cannot be consumed even for the first arguments",
    !(await checkPolicy("mcp_call", input, 7)).allow);
  pruefe("legacy batch never debited", globalThis.__zeilen[0].verbleibend === 25);
}

if (fehler > 0) process.exit(1);
console.log(
  "OK — Order Release: covers the order, never R3, never without entertainment, never any other tool, counted and limited.",
);
