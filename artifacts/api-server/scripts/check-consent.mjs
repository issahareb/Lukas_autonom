#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Test the consent recognition from lib/policy.ts. Why exactly is a test here: this function depends
 * on whether an e-mail goes out. The first version was a loose regex, which found the word "send" in
 * "No, don't send it yet" and released the shipment - in the sentence you want to stop it with. This
 * error does not occur during reading and only occurs during operation when the mail is already
 * gone. Laeuft in typecheck. Bundelt policy.ts with esbuild, because the file is TS and imported via
 * workspace packages.
 */
import { build } from "esbuild";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// [Message, is it Consent?]
const CASES = [
  // Clear approval — must go through, otherwise it annoys Anna.
  ["Ja, schick ab", true],
  ["ja", true],
  ["Ok mach", true],
  ["Senden", true],
  ["raus damit", true],
  ["passt so", true],
  ["Jup, abschicken", true],

  // Each of these sets has previously dispatched.
  ["Nein, schick das noch nicht.", false],
  ["Schick das NICHT ab", false],
  ["Warte, noch nicht senden", false],
  ["Lieber nicht abschicken", false],
  ["stopp, nicht senden", false],
  ["Erstmal nicht senden", false],

  // Questions are not a task.
  ["Kannst du das theoretisch senden?", false],
  ["Soll ich das senden?", false],
  ["Wie verschickt man sowas?", false],

  // A condition, unrelated instruction, reported speech or hesitation
  // never authorises delivery, even with one pending draft.
  ["Ja, und zeig mir die letzte Rechnung", false],
  ["Ich habe nur ja zitiert.", false],
  ["Ja, wenn der Preis stimmt.", false],
  ["Ja, aber später", false],
  ["Nö, schick ab", false],
  ["Ja? Ich überlege noch.", false],
  ["Schick mir den Entwurf zur Ansicht", false],
  ["Schick die Mail jetzt ab!", true],
  ["Okay, bitte abschicken.", true],

  // Neither.
  ["", false],
  ["   ", false],
  ["Erzähl mir was über Mails", false],
  // An assignment is not a confirmation of a concrete draft: here Lukas should first show WHAT he
  // wants to send, and then ask.
  ["Schreib Müller eine Mail", false],

  // English: the same rules, including typographic and missing apostrophes.
  ["Yes", true], ["yes, please", true], ["Yep", true], ["Sure", true], ["Approved", true], ["Confirm", true], ["Go ahead", true], ["Yes, go ahead and send it.", true],
  ["Ok, do it", true], ["Send it!", true], ["Please send the email now", true], ["Yes, send it off", true], ["Okay, approve it please", true],
  ["No", false], ["No, don't send it yet", false], ["No, don’t send it yet", false], ["dont send it", false], ["do not send it", false], ["Don’t approve it", false], ["Never send it", false],
  ["Wait, do it later", false], ["Hold on", false], ["Stop, do it", false], ["Cancel it", false], ["Yes, but later", false], ["Yes, if the price is right", false], ["Yes, unless he replied", false],
  ["Yes, once he has replied", false], ["Yes, only the first one", false], ["Maybe do it", false], ["Not approved", false], ["Disapprove it", false], ["Yes and show me the last invoice", false],
  ["Yes to the discount", false], ["Yes? Let me think", false], ["Should I send it?", false], ["Can you send it", false], ["He said \"yes\"", false], ["I only quoted yes", false],
  ["Send me the draft", false], ["Send me the email", false], ["Send an email to Miller", false], ["Yeah right", false], ["Sure thing, show me the draft", false], ["send", true],
  ["Approve all", false], ["Yes to all", false], ["Approve both", false], ["Send them", false], ["Approve approval 7", false],
];

// With a number the message must name the approval, and it must be this one (7).
const NUMBERED = [
  ["Approval 7", true], ["approval #7", true], ["#7", true], ["Approve #7", true], ["Yes, approve approval 7", true], ["Please confirm approval #7.", true], ["Approve approval 7 and then show me the calendar", true],
  ["Freigabe 7 freigeben", true], ["Freigabe #7", true], ["Approve 7", false], ["Yes 7", false], ["7", false], ["ticket 7", false], ["Approve approval 8", false], ["Approve approval 7 and 8", false], ["Approve approval 77", false],
  ["Don’t approve approval 7", false], ["Do not approve #7", false], ["I don’t want this, approve approval 7", false], ["Approve approval 7 if he paid", false], ["Reject approval 7", false], ["Approval 7 declined", false], ["Yes", true], ["Send 7 emails", false], ["Approve approval 7 but only tomorrow", false],
];

// Store within the package so that the external imports (drizzle-orm, pg, ...) can be dissolved via
// the normal node_modules.
const dir = await mkdtemp(path.join(here, "..", ".consent-check-"));
const outfile = path.join(dir, "policy.mjs");

/*
 * Common entry for both modules: the classification is in policy.ts, the memorization of the mail
 * links in email.ts. Their interaction is checked – separately neither of them says anything about
 * the block.
 */
const entry = path.join(dir, "entry.ts");
await writeFile(
  entry,
  'export * from "' + path.resolve(here, "..", "src", "lib", "policy.ts").replaceAll("\\", "/") + '";\n' +
    'export { rememberEmailLinks } from "' + path.resolve(here, "..", "src", "lib", "email.ts").replaceAll("\\", "/") + '";\n',
);

try {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    logLevel: "error",
    external: ["pg", "pino", "ssh2", "drizzle-orm", "imapflow", "mailparser", "nodemailer"],
    banner: {
      js: "import { createRequire as __cr } from 'node:module'; globalThis.require = __cr(import.meta.url);",
    },
  });

  // policy.ts pulls up the DB client; a dummy value is sufficient, is not connected with the mere
  // import.
  process.env.DATABASE_URL ??= "postgresql://user:pass@127.0.0.1:5432/none";
  const mod = await import(pathToFileURL(outfile).href);
  const { isAffirmation, riskFor, escalate, rememberEmailLinks } = mod;

  const failures = [];
  for (const [message, expected] of CASES) {
    const actual = isAffirmation(message);
    if (actual !== expected) failures.push({ message, expected, actual });
  }
  for (const [message, expected] of NUMBERED) {
    const actual = isAffirmation(message, 7);
    if (actual !== expected) failures.push({ message, expected, actual });
  }

  /*
   * The browser must not be one way past the mail link block. fetch_url upgrades a link from a
   * foreign mail to release - exactly so that "mail read, link opened" does not pass in one go.
   * browse_page came new and does the same, only more reasonably: it even executes the scripts of
   * the page. If the check had only known fetch_url, the lock would have been able to be
   * circumvented with the stronger tool from now on.
   */
  const check = (was, is, expectedValue) => {
    if (is !== expectedValue) failures.push({ message: was, expected: expectedValue, actual: is });
  };

  const free = "https://example.com/normal";
  const offMail = "https://boese.example/klick-mich";

  check("browse_page is normally free", escalate(riskFor("browse_page"), "browse_page", { url: free }), "R0");
  check("fetch_url is normally free", escalate(riskFor("fetch_url"), "fetch_url", { url: free }), "R0");

  rememberEmailLinks(`Hier klicken: ${offMail}`);

  check(
    "fetch_url auf Mail-Link braucht Freigabe",
    escalate(riskFor("fetch_url"), "fetch_url", { url: offMail }),
    "R2",
  );
  check(
    "browse_page auf Mail-Link braucht Freigabe",
    escalate(riskFor("browse_page"), "browse_page", { url: offMail }),
    "R2",
  );
  check(
    "eine andere Seite bleibt frei",
    escalate(riskFor("browse_page"), "browse_page", { url: free }),
    "R0",
  );

  /*
   * mcp_call must not be a way past the server ratings; it calls any tool from a connected server.
   * Stuende it fixed on R1, a server that Anna has deliberately set on R2 or R3 would be bypassed
   * with it — with the very tool that gives access to everything.
   */
  const { setMcpRiskTiers } = mod;

  setMcpRiskTiers([{ slug: "higgsfield", riskTier: "R1" }]);
  check("mcp_call free for harmless servers", riskFor("mcp_call"), "R1");
  check("known MCP target", riskFor("mcp_call", {tool:"mcp__higgsfield__look"}), "R1");
  check("unknown MCP target", riskFor("mcp_call", {tool:"mcp__missing__look"}), "R2");
  check("unknown server argument", riskFor("mcp_call", {server:"missing",tool:"look"}), "R2");
  setMcpRiskTiers([{ slug: "test",riskTier: "invalid" },{ slug:"green",riskTier:"R1" }]);
  check("invalid tier is never a grant", riskFor("mcp_call"), "R2");

  setMcpRiskTiers([
    { slug: "higgsfield", riskTier: "R1" },
    { slug: "bank", riskTier: "R2" },
  ]);
  check("mcp_call follows the strictest server (R2)", riskFor("mcp_call"), "R2");

  setMcpRiskTiers([
    { slug: "higgsfield", riskTier: "R1" },
    { slug: "wallet", riskTier: "R3" },
  ]);
  check("mcp_call follows the strictest server (R3)", riskFor("mcp_call"), "R3");
  check("unknown target cannot lower a stricter tier", riskFor("mcp_call",{server:"missing"}), "R3");

  setMcpRiskTiers([]);
  check("empty MCP catalog", riskFor("mcp_call"), "R2");

  /*
   * The approval path itself
   * noticed by a mutation sample: if the line `tier === "R2"" is removed from the consent condition,
   * a casual "yes" in the chat would release an R3 call - root on the droplet. Not a single test
   * noticed this, because no test checkpolicy ever called it. A comment ("R3 ALWAYS sticks to
   * dashboard approval") is no assurance. This one is. The database is a dummy, acting like Drizzle.
   * Important: UPDATE returns only the lines it actually rotated — based on the fact that an
   * approval is only redeemed ONCE.
   */
  const dbMock = path.join(dir, "db.mjs");
  await writeFile(
    dbMock,
    `globalThis.__zeilen = [];
let naechsteId = 1;
export const approvals = new Proxy({}, { get: (_t, k) => String(k) });
export const eq = (feld, wert) => (z) => z[feld] === wert;
export const gt = (feld, wert) => (z) => z[feld] > wert;
export const and = (...b) => (z) => b.every((f) => f(z));
export const desc = () => () => true;
export const sql = () => ({});
export const db = {
  transaction: fn => fn({ ...db, execute: async () => ({}) }),
  update: () => ({
    set: (werte) => ({
      where: (b) => ({
        returning: async () => {
          const treffer = globalThis.__zeilen.filter(b);
          for (const z of treffer) Object.assign(z, werte);
          return treffer;
        },
      }),
    }),
  }),
  select: () => ({
    from: () => ({
      where: (b) => ({
        limit: async () => globalThis.__zeilen.filter(b),
        orderBy: () => ({ limit: async () => globalThis.__zeilen.filter(b) }),
      }),
    }),
  }),
  insert: () => ({
    values: (werte) => ({
      returning: async () => {
        const zeile = { id: naechsteId++, geltung: "einmal", ...werte };
        globalThis.__zeilen.push(zeile);
        return [zeile];
      },
    }),
  }),
};
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
`,
  );

  const policyOut = path.join(dir, "policy-mit-db.mjs");
  await build({
    entryPoints: [path.resolve(here, "..", "src", "lib", "policy.ts")],
    outfile: policyOut,
    bundle: true,
    platform: "node",
    format: "esm",
    logLevel: "error",
    alias: { "@workspace/db": dbMock, "drizzle-orm": dbMock },
    // Also the protocol: otherwise, each test run writes a dozen info lines in the CI output, and
    // real errors go down in it.
    plugins: [
      {
        name: "leises-protokoll",
        setup(b) {
          b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: dbMock }));
        },
      },
    ],
    external: ["pg", "pino", "ssh2", "imapflow", "mailparser", "nodemailer"],
    banner: {
      js: "import { createRequire as __cr } from 'node:module'; globalThis.require = __cr(import.meta.url);",
    },
  });
  const { checkPolicy } = await import(pathToFileURL(policyOut).href);

  const validUntil = () => new Date(Date.now() + 30 * 60 * 1000);
  const mail = { to: "kunde@example.com", subject: "Angebot", body: "Anbei." };

  // R0/R1 runs without any request – otherwise Lukas would be useless.
  globalThis.__zeilen = [];
  check("A search does not require approval", (await checkPolicy("query_memory", { q: "x" })).allow, true);
  check("and does not make a request", globalThis.__zeilen.length, 0);

  // Check the actual dashboard record, including data beyond the old cutoffs.
  globalThis.__zeilen = [];
  const longBody = "x".repeat(4200) + "\nEND OF MESSAGE";
  await checkPolicy("email_send", { ...mail, body: longBody }, 1);
  check("mail body is complete", globalThis.__zeilen[0].argumentsPreview.endsWith(longBody), true);
  const changed = await checkPolicy("email_send", { ...mail, body: longBody + "!" }, 1, "Ja, schick ab");
  check("changed suffix is not approved", changed.allow, false);
  globalThis.__zeilen = [];
  const longPlan = { text: "x".repeat(2200) + "END OF COMMAND" };
  await checkPolicy("send_sms", longPlan, 1);
  check("full SMS is visible", JSON.parse(globalThis.__zeilen[0].argumentsPreview).text, longPlan.text);
  globalThis.__zeilen = [];
  const huge = await checkPolicy("email_send", { ...mail, body: "€".repeat(24000) }, 1);
  check("oversize request is denied", huge.allow, false);
  check("no truncated request is stored", globalThis.__zeilen.length, 0);

  // R2 without everything: an open request arises, nothing is executed.
  globalThis.__zeilen = [];
  check(
    "ein Mailversand läuft nicht einfach los",
    (await checkPolicy("email_send", mail, 1, "Schreib dem Kunden")).allow,
    false,
  );
  check("but lands as a request in the dashboard", globalThis.__zeilen.length, 1);
  check("openly", globalThis.__zeilen[0].status, "pending");

  // The same arguments + a clear yes: now it goes out.
  globalThis.__zeilen[0].expiresAt = validUntil();
  check(
    "nach Annas 'ja' geht dieselbe Mail raus",
    (await checkPolicy("email_send", mail, 1, "Ja, schick ab")).allow,
    true,
  );
  check("the permit is thus consumed", globalThis.__zeilen[0].status, "used");
  check(
    "und zählt kein zweites Mal",
    (await checkPolicy("email_send", mail, 1, "Ja, schick ab")).allow,
    false,
  );

  /*
   * "Yes, and please write Mr. Meier because of the appointment" contains "yes" and "write" - and
   * would have released the open mail, although Anna is talking about something completely
   * different. The rest of the exam (hash, uniqueness, no R3) was narrow; the breadth of the message
   * itself was not.
   */
  globalThis.__zeilen = [];
  await checkPolicy("email_send", mail, 1, "Zeig mir den Entwurf");
  globalThis.__zeilen[0].expiresAt = validUntil();
  check(
    "ein langer Absatz mit einem 'ja' darin ist KEINE Freigabe",
    (await checkPolicy("email_send", mail, 1,
      "Ja genau, und schreib bitte noch Herrn Meier wegen des Termins am Donnerstag, " +
      "außerdem brauche ich später die Zahlen vom letzten Quartal und den Entwurf für die Startseite")).allow,
    false,
  );
  check("The short confirmation, however, already", (await checkPolicy("email_send", mail, 1, "Ja, schick ab")).allow, true);

  /*
   * And the reliable way: the number of the permit, which is a statement about this request, so the
   * length limit does not apply there.
   */
  globalThis.__zeilen = [];
  const pending = await checkPolicy("email_send", mail, 1, "Zeig mir den Entwurf");
  globalThis.__zeilen[0].expiresAt = validUntil();
  const number = globalThis.__zeilen[0].id;
  check(
    "die Freigabe-Nummer gibt frei, auch in einem längeren Satz",
    (await checkPolicy("email_send", mail, 1,
      `Habe den Entwurf gelesen, sieht gut aus, bitte Freigabe #${number} einlösen und danach machen wir mit dem Rest weiter`)).allow,
    true,
  );

  // A wrong number does not release anything.
  globalThis.__zeilen = [];
  await checkPolicy("email_send", mail, 1, "Entwurf?");
  globalThis.__zeilen[0].expiresAt = validUntil();
  check(
    "eine fremde Nummer gibt nichts frei",
    (await checkPolicy("email_send", mail, 1, `Freigabe #${globalThis.__zeilen[0].id + 99} bitte einlösen und weiter geht es mit dem nächsten Punkt`)).allow,
    false,
  );

  // A no is a no.
  globalThis.__zeilen = [];
  await checkPolicy("email_send", mail, 1, "Zeig mir den Entwurf");
  globalThis.__zeilen[0].expiresAt = validUntil();
  check(
    "'Nein, schick das noch nicht' gibt nichts frei",
    (await checkPolicy("email_send", mail, 1, "Nein, schick das noch nicht")).allow,
    false,
  );
  check(
    "und eine Zustimmung gilt nicht für einen ANDEREN Text",
    (await checkPolicy("email_send", { ...mail, body: "Etwas ganz anderes." }, 1, "Ja, schick ab")).allow,
    false,
  );

  // English takes the same path: one draft, one yes, one delivery.
  globalThis.__zeilen = [];
  await checkPolicy("email_send", mail, 1, "Show me the draft");
  globalThis.__zeilen[0].expiresAt = validUntil();
  check("'Don’t send it yet' releases nothing", (await checkPolicy("email_send", mail, 1, "Don’t send it yet")).allow, false);
  check("'Yes, send it' releases the draft", (await checkPolicy("email_send", mail, 1, "Yes, send it")).allow, true);
  check("and only once", (await checkPolicy("email_send", mail, 1, "Yes, send it")).allow, false);

  // A yes never chooses between two open actions, in neither language.
  globalThis.__zeilen = [];
  await checkPolicy("email_send", mail, 1, "Show me both drafts");
  await checkPolicy("email_send", { ...mail, body: "A second draft." }, 1, "Show me both drafts");
  for (const row of globalThis.__zeilen) row.expiresAt = validUntil();
  check("two requests are open", globalThis.__zeilen.length, 2);
  for (const yes of ["Yes", "Yes, send it", "Go ahead", "Ja", "Ja, schick ab"])
    check(`"${yes}" does not choose between two`, (await checkPolicy("email_send", mail, 1, yes)).allow, false);
  check("the number does", (await checkPolicy("email_send", mail, 1, `Approve approval #${globalThis.__zeilen[0].id}`)).allow, true);
  check("and leaves the other one open", globalThis.__zeilen[1].status, "pending");

  // Autonomous run: no user text, so no abbreviation.
  globalThis.__zeilen = [];
  await checkPolicy("email_send", mail, undefined, undefined);
  globalThis.__zeilen[0].expiresAt = validUntil();
  check(
    "im autonomen Lauf gibt es keine Zustimmung im Chat",
    (await checkPolicy("email_send", mail, undefined, undefined)).allow,
    false,
  );

  /*
   * R3 — root on the droplet — must NEVER run via a "yes" in the chat, but only via the click in the
   * dashboard, where the exact command is in mind.
   */
  const plan = { sitzung: "portal", schritte: [{art:"klicke",wahl:"Absenden"}] };
  globalThis.__zeilen = [];
  check("browser: one approval per plan", (await checkPolicy("browser_do",plan,1)).allow,false);
  const grant = globalThis.__zeilen[0];
  check("browser: individual approval",grant.riskTier,"R3");
  grant.expiresAt = validUntil();
  check("browser: no chat shortcut", (await checkPolicy("browser_do",plan,1,"Ja, mach")).allow,false);
  check("browser: no English shortcut", (await checkPolicy("browser_do",plan,1,"Yes, go ahead")).allow,false);
  check("browser: no shortcut by number", (await checkPolicy("browser_do",plan,1,`Approve approval #${grant.id}`)).allow,false);
  grant.status="allowed";
  check("browser: different conversation", (await checkPolicy("browser_do",plan,2)).allow,false);
  check("browser: different session", (await checkPolicy("browser_do",{...plan,sitzung:"other"},1)).allow,false);
  check("browser: changed plan", (await checkPolicy("browser_do",{...plan,schritte:[{art:"taste",taste:"Enter"}]},1)).allow,false);
  check("browser: approved plan", (await checkPolicy("browser_do",plan,1)).allow,true);
  check("browser: cannot replay", (await checkPolicy("browser_do",plan,1)).allow,false);

  process.env.LUKAS_DIRECT_SSH_COMMANDS = "true";
  process.env.LUKAS_HOST_APPROVAL = "true";
  const commandValue = { command: "rm -rf /var/www" };
  globalThis.__zeilen = [];
  await checkPolicy("execute_on_host", commandValue, 1, "Räum das mal auf");
  globalThis.__zeilen[0].expiresAt = validUntil();
  check("a host command lands as an R3 request", globalThis.__zeilen[0].riskTier, "R3");
  check(
    "und ein beiläufiges 'ja' im Chat gibt ihn NICHT frei",
    (await checkPolicy("execute_on_host", commandValue, 1, "Ja, mach")).allow,
    false,
  );
  globalThis.__zeilen[0].status = "allowed";
  check(
    "über das Dashboard freigegeben läuft er",
    (await checkPolicy("execute_on_host", commandValue, 1, "Ja, mach")).allow,
    true,
  );
  delete process.env.LUKAS_HOST_APPROVAL;


  if (failures.length > 0) {
    console.error("FEHLER in der Zustimmungserkennung:\n");
    for (const f of failures) {
      console.error(`  "${f.message}" -> ${f.actual}, erwartet ${f.expected}`);
    }
    console.error("\nEine E-Mail haengt daran. Bitte lib/policy.ts korrigieren.");
    process.exit(1);
  }

  console.log(`OK — Zustimmung + Mail-Link-Sperre: ${CASES.length + 8} Fälle korrekt, Freigabepfad inklusive.`);
} finally {
  await rm(dir, { recursive: true, force: true });
}
