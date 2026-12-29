// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {fixtureReview,withReview} from "../bench/regression/reviewed-connector.mjs";
/*
 * A task grant can cover several calls to one tool in the same conversation.
 * Check the count, expiry, tool, conversation and risk tier. R3 actions and
 * email confirmations still require individual decisions.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".auftrag-check-"));
const out = join(dir, "p.mjs");
const mock = join(dir, "a.mjs");

/*
 * The dummy is the rows of the approval table — and the conditions on which the whole thing is
 * based. An update ... where without real filters would be worthless here: the limits ARE the
 * filters.
 */
writeFileSync(
  mock,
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
  transaction: fn => fn({ ...db, execute: async () => ({}) }),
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
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "a",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|email|code-sandbox)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
}).catch((e) => {
  console.error("Bundle failed:", String(e.message).slice(0, 400));
  process.exit(1);
});

process.env.LUKAS_WALLET_TENANT = "fixture-org";
const { checkPolicy: policyGate, setMcpRiskTiers, APPROVAL_REVISION } = await import(`file://${out}`);
const connectorFixture = fixtureReview("higgsfield", "generate_video");
const checkPolicy = withReview(policyGate, connectorFixture);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};

// Higgsfield as MCP server, on R2 — the normal case.
setMcpRiskTiers([{ slug: "higgsfield", riskTier: "R2" }]);
const WZ = "mcp__higgsfield__generate_video";
const later = () => new Date(Date.now() + 30 * 60 * 1000);

const job = (opts = {}) => ({
  id: 1,
  tenantId: "fixture-org",
  conversationId: 7,
  tool: WZ,
  riskTier: "R2",
  argumentsHash: "egal",
  policyRevision: APPROVAL_REVISION,
  connectorScope: connectorFixture.scope,
  argumentsPreview: "",
  status: "allowed",
  geltung: "auftrag",
  verbleibend: 25,
  createdAt: new Date(),
  decidedAt: new Date(),
  expiresAt: later(),
  ...opts,
});

// 1 A contract release covers further calls • ÷ konzept struktur -
globalThis.__zeilen = [job()];
{
  const a = await checkPolicy(WZ, { prompt: "Clip 1" }, 7);
  const b = await checkPolicy(WZ, { prompt: "Clip 2 — ganz andere Argumente" }, 7);
  const c = await checkPolicy(WZ, { prompt: "Clip 3" }, 7);
  check("The first clip is running", a.allow === true);
  check("The second also — WITHOUT a new question", b.allow === true);
  check("And the third as well", c.allow === true);
  check("No new request has been made", globalThis.__zeilen.length === 1);
  check("And every call is counted.", globalThis.__zeilen[0].verbleibend === 22);
}

// Even with the same conversation, tool, revision and connector, a different
// tenant's job grant must stay untouched.
globalThis.__zeilen = [job({ tenantId: "other-org" })];
{
  const result = await checkPolicy(WZ, { prompt: "Clip 1" }, 7);
  check("A different tenant must request a new approval", !result.allow && result.approvalId !== 1);
  check("The other tenant's allowance stays intact", globalThis.__zeilen[0].verbleibend === 25);
  check("The new request belongs to this tenant", globalThis.__zeilen.at(-1).tenantId === "fixture-org");
}

// 2. R3 is excluded
/*
 * Money, access data and the irreversible remain individual decisions – even if an order release is
 * not complete.
 */
globalThis.__zeilen = [job({ tool: "execute_on_host", riskTier: "R3" })];
process.env.LUKAS_DIRECT_SSH_COMMANDS = "true";
  process.env.LUKAS_HOST_APPROVAL = "true";
{
  const e = await checkPolicy("execute_on_host", { command: "rm -rf /" }, 7);
  check("R3 is NOT covered by an order release", e.allow === false);
}
delete process.env.LUKAS_HOST_APPROVAL;

// Without entertainment, it never takes hold.
/*
 * The autonomous run has no conversationId. A permit that Anna has given in the chat must not cover
 * anything there - otherwise works at three o'clock something with a permit that was intended for a
 * conversation in the afternoon.
 */
globalThis.__zeilen = [job({ conversationId: null })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, undefined);
  check("without maintenance, the order release does not apply", e.allow === false);
}

// Just the same tool, just the same entertainment
globalThis.__zeilen = [job()];
{
  const otherTool = await checkPolicy("email_send", { an: "x@y.de" }, 7);
  check(
    "Approval for Clips is NOT allowed",
    otherTool.allow === false,
  );
}
globalThis.__zeilen = [job()];
{
  const otherConversation = await checkPolicy(WZ, { prompt: "Clip" }, 999);
  check(
    "And it is not valid in another conversation",
    otherConversation.allow === false,
  );
}

// Depleted is depleted
globalThis.__zeilen = [job({ verbleibend: 0 })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, 7);
  check("If there are 0 remaining calls, then ask again", e.allow === false);
}

// Strategy Skills Gemstone Model — Concept
globalThis.__zeilen = [job({ expiresAt: new Date(Date.now() - 1000) })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, 7);
  check("an expired order release no longer applies", e.allow === false);
}

// A one-time release will NOT become a release order —
/*
 * If you pressed "Allow," you allowed that one call, and if you quietly released the order, the
 * difference between the two buttons would be meaningless.
 */
globalThis.__zeilen = [job({ geltung: "einmal", argumentsHash: "passt-nicht" })];
{
  const e = await checkPolicy(WZ, { prompt: "Clip" }, 7);
  check(
    "A one-time release does not cover other arguments",
    e.allow === false,
  );
}

// Consent in chat applies to MCP — and to the order —
/*
 * Before, email_send was the only tool where "yes, do" in chat replaces dashboard approval. For a
 * job like "generier six clips" is exactly the right form: Anna's own unchanged text.
 */
globalThis.__zeilen = [
  job({ status: "pending", geltung: "einmal", verbleibend: 0, argumentsHash: null }),
];
{
  // The hash must fit the arguments – therefore, first request.
  globalThis.__zeilen = [];
  const erst = await checkPolicy(WZ, { prompt: "Clip 1" }, 7);
  check("The first time, they are asked", erst.allow === false && erst.approvalId);

  const then = await checkPolicy(WZ, { prompt: "Clip 1" }, 7, "Ja, mach");
  check("Anna's 'Yes, do' in chat is free", then.allow === true);

  const line = globalThis.__zeilen[0];
  check("and from this becomes a CONTRACT release", line.geltung === "auftrag");
  check("which is immediately consumed", line.verbleibend === 24);

  const next = await checkPolicy(WZ, { prompt: "Clip 2 — anderer Text" }, 7);
  check("Next Clip is Without a New Question", next.allow === true);
}

// A "no" in the chat does not release anything
globalThis.__zeilen = [];
{
  await checkPolicy(WZ, { prompt: "Clip X" }, 7);
  const no = await checkPolicy(WZ, { prompt: "Clip X" }, 7, "Nein, lieber noch nicht");
  check("A 'no' does not release", no.allow === false);
  check("and does not make it a release of orders", globalThis.__zeilen[0].geltung === "einmal");
}

// 10. A chat confirmation grants one email send.
/*
 * The difference that check-consent.mjs caught on the first attempt: "Yes, send off" means THE draft
 * that Anna just read - not every mail of the next half hour. A mail is gone once it is gone, and it
 * ends up with a third party; a clip costs credits and is then in his own account.
 */
globalThis.__zeilen = [];
{
  const erst = await checkPolicy("email_send", { an: "kunde@x.de", text: "Angebot" }, 7);
  check("The mail is first requested", erst.allow === false);

  const then = await checkPolicy(
    "email_send",
    { an: "kunde@x.de", text: "Angebot" },
    7,
    "Ja, schick ab",
  );
  check("Anna's 'Yes, send it off' releases her", then.allow === true);
  check(
    "but this will NOT be order release",
    globalThis.__zeilen[0].geltung === "einmal",
  );
  check("it is consumed", globalThis.__zeilen[0].status === "used");

  const second = await checkPolicy("email_send", { an: "anderer@x.de", text: "Noch was" }, 7);
  check("The next mail is requested again", second.allow === false);
}

// A dispatcher is not a named tool. Its next call could involve an entirely
// different service. Even old batch grants must fail on this path.
globalThis.__zeilen = [];
{
  const input = { server: "higgsfield", tool: "generate_video", args: { prompt: "Clip A" } };
  const one = await checkPolicy("mcp_call", input, 7);
  check("dispatcher asks before use", !one.allow);
  const yes = await checkPolicy("mcp_call", input, 7, "Ja");
  check("dispatcher confirmation can be redeemed once", yes.allow && globalThis.__zeilen[0].status === "used");
  check("another tool requires another approval", !(await checkPolicy("mcp_call", { ...input, tool:"publish_video" }, 7)).allow);
  const hash = globalThis.__zeilen[0].argumentsHash;
  globalThis.__zeilen = [job({tool:"mcp_call",argumentsHash:hash})];
  check("legacy dispatcher batches cannot be consumed even for the first arguments",
    !(await checkPolicy("mcp_call", input, 7)).allow);
  check("legacy batch never debited", globalThis.__zeilen[0].verbleibend === 25);
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Order Release: covers the order, never R3, never without entertainment, never any other tool, counted and limited.",
);
