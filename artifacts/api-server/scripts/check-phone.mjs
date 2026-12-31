// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check how what a phone provider sends becomes a number, and that's the critical point in the whole
 * phone journey: it's where you decide WHAT Lukas gets a caller. If it does not reach, a stranger
 * gets the operator's private credit — or the operator himself is not recognized and talks to the
 * public Lukas. Everyone must fall on the same key.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

process.env.LUKAS_OWNER_NAME = "Anna Beispiel";

const dir = mkdtempSync(join(process.cwd(), ".telefon-check-"));
const out = join(dir, "phone.mjs");
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
  `
import { randomUUID } from "node:crypto";
const tracked = new Map();
export const findPhoneContacts = async () => globalThis.telefonSuchtreffer ?? [];
export const phoneContacts = async () => JSON.stringify(globalThis.telefonSuchtreffer ?? []);
export const newTrackedCall = async (nummer, anlass) => {
  const id = randomUUID(); tracked.set(id, { nummer, anlass }); return id;
};
export const updateCall = async (id, patch) => {
  (globalThis.telefonStatusUpdates ??= []).push({ id, patch });
  if (patch.liveBereit) globalThis.telefonProtokoll.push({ ...tracked.get(id), richtung: "ausgehend", ergebnis: "angenommen", stufe: globalThis.telefonEintrag?.stufe ?? "oeffentlich" });
};
export const db = {
  select: () => ({ from: table => ({ where: () => {
    const rows = table === phoneCalls ? (globalThis.telefonHistorie ?? []) : (globalThis.telefonLookupTreffer ?? (globalThis.telefonEintrag ? [globalThis.telefonEintrag] : []));
    return {limit: async n => rows.slice(0,n), orderBy: () => ({limit: async n => rows.slice(0,n)})};
  } }) }),
  update: (table) => ({ set: (row) => {
    if (table === phoneNumbers && Object.keys(row).some(key => key !== "zuletztGesehen")) {
      (globalThis.telefonNummernSchreibversuche ??= []).push({ operation: "update", row });
      throw new Error("Test forbids persistent phone permissions");
    }
    return { where: () => globalThis.telefonLastSeenPending ? new Promise(() => {}) : Promise.resolve() };
  } }),
  insert: (table) => ({ values: (row) => {
    if (table !== phoneCalls) {
      (globalThis.telefonNummernSchreibversuche ??= []).push({ operation: "insert", row });
      throw new Error("Test forbids persistent phone permissions");
    }
    globalThis.telefonProtokoll.push(row); return Promise.resolve();
  } }),
};
export const phoneNumbers = {}; export const phoneCalls = {};
export const and = (...args) => args; export const gte = () => ({}); export const eq = () => ({}); export const desc = () => ({}); export const sql = () => ({});
export const logger = { warn() {}, info() {}, error() {} };
export const buildSystemPrompt = async () => { globalThis.telefonPromptBuilds = (globalThis.telefonPromptBuilds ?? 0) + 1; return "privat"; };
export const buildPublicSystemPrompt = async (channel) => { if (channel !== "telefon") throw new Error("External calls must use the phone prompt"); globalThis.telefonPromptBuilds = (globalThis.telefonPromptBuilds ?? 0) + 1; return "oeffentlich"; };
export const VOICE_RULE = ""; export const voiceAudio = () => ({});
export const voiceModel = () => "gpt-live-1";
export const acceptLiveSipSession = async (options) => {
  if (typeof options.instructions !== "function") throw new Error("Phone prompt must be lazy");
  if (globalThis.telefonExpectedPromptBuilds !== undefined && (globalThis.telefonPromptBuilds ?? 0) !== globalThis.telefonExpectedPromptBuilds) {
    throw new Error("Prompt was built before SIP accept");
  }
  // Simulate a later backend delegation; existing assertions inspect its prompt.
  globalThis.telefonAnnahmen.push({ ...options, instructions: await options.instructions() });
  if (globalThis.telefonAnnahmeFehler) throw new Error("temporary accept failure");
  if (globalThis.telefonEndeBeiAnnahme) await options.onTelefonEnd?.("provider_closed");
};
export const rejectLiveSipSession = async () => {};
`,
);

await build({
  stdin: {
    contents: 'export * from "./src/lib/phone.ts";\nexport { ownerCallGrantFromMessage } from "./src/lib/owner-call-grant.ts";\nexport { pruefeTelefonKontext } from "./src/lib/telnyx.ts";\nexport { telefonOwnerContactId, inspectTelefonOwnerContact } from "./src/lib/phone-owner.ts";',
    resolveDir: process.cwd(), sourcefile: "telefon-test-entry.ts", loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /^\.\// }, (args) =>
          args.importer.endsWith("/phone.ts") && !["./modules", "./telnyx", "./owner-call-grant", "./phone-owner", "./phone-number", "./current-call", "./business-phone", "./operator"].includes(args.path) ? { path: mock } : undefined,
        );
      },
    },
  ],
});

const { normalisiere: normalize, nummerAusSip: numberOffSip, tatsaechlicheStufe: actualTier, starteAnruf: startCall, nimmAn: takeAn, ownerCallGrantFromMessage, pruefeTelefonKontext: checkPhoneContext, telefonOwnerContactId: phoneOwnerContactId, inspectTelefonOwnerContact: inspectPhoneOwnerContact } = await import(out);

let errorValue = 0;
const check = (condition, text) => {
  if (!condition) {
    console.error("FEHLER — " + text);
    errorValue++;
  }
};

const EXPECTED = "4915112345678";

// 1. Same number, many spellings
for (const [raw, how] of [
  ["+49 151 12345678", "international mit Leerzeichen"],
  ["+4915112345678", "international kompakt"],
  ["0151 12345678", "deutsches Inlandsformat"],
  ["004915112345678", "mit Amtsnullen"],
  ["49-151-12345678", "mit Bindestrichen"],
  ["(+49) 151 / 123 456 78", "mit Klammern und Schraegstrich"],
]) {
  check(normalize(raw) === EXPECTED, `${how}: "${raw}" muss ${EXPECTED} ergeben, war ${normalize(raw)}`);
}

// From the SIP-From-Header
for (const [header, how] of [
  ['"Anna" <sip:+4915112345678@sip.twilio.com>', "mit Anzeigename und Plus"],
  ["<sip:4915112345678@sip.api.openai.com>", "spitze Klammern"],
  ["sip:4915112345678@host;transport=tls", "mit Transport-Parameter"],
  ['"Anna Beispiel" <sip:004915112345678@host>;tag=abc123', "mit Tag hinten dran"],
]) {
  check(
    numberOffSip(header) === EXPECTED,
    `${how}: ${header} muss ${EXPECTED} ergeben, war ${numberOffSip(header)}`,
  );
}

// What NOT to go through – — A foreign number must never fall on Anna’s key—otherwise, a
// similar-looking header is enough to get to the private Lukas.
for (const fremd of [
  '"Anna" <sip:4915199999999@host>',
  "<sip:4930123456@host>",
  '"4915112345678" <sip:4930999999@host>',
]) {
  check(
    numberOffSip(fremd) !== EXPECTED,
    `Fremde Nummer darf nicht als Anna gelten: ${fremd} ergab ${numberOffSip(fremd)}`,
  );
}

// The display name is called last, the real number is in the URI – who reads the name first, lets
// with a fake name be fooled.
check(
  numberOffSip('"4915112345678" <sip:4930999999@host>') === "4930999999",
  "Die Nummer muss aus der sip:-URI kommen, nicht aus dem frei waehlbaren Anzeigenamen",
);

// Unusables fall on empty, not on anything —
for (const murks of ["", "anonymous", "<sip:anonymous@anonymous.invalid>"]) {
  check(
    normalize(numberOffSip(murks)).length === 0,
    `Ohne Nummer muss leer herauskommen: "${murks}" ergab "${numberOffSip(murks)}"`,
  );
}

// The number display as identification — and the strict switch
/*
 * The real vulnerability of the telephone route: the number in the From-Header claims the calling
 * network. With a VoIP connection, it can be released. If you know Anna's number and Lukas' number,
 * you can announce what Lukas knows about Anna. The test is both — that the strict switch is
 * working, AND that it does not lock Anna when LUKAS SELF has called. A switch that also takes the
 * own callbacks, was switched off first.
 */
/*
 * Without configuration, it remains the comfortable behavior — Anna’s decision. The risk (forgeable
 * number) is in docs/SAFERHEITmodel.md; he makes the balance.
 */
delete process.env.LUKAS_TELEFON_STRENG;
check(
  actualTier("privat", false, "4915112345678") === "privat",
  "ohne Schalter bleibt es beim bequemen Verhalten",
);

process.env.LUKAS_TELEFON_STRENG = "true";
check(
  actualTier("privat", false, "4915112345678") === "oeffentlich",
  "streng: ein EINGEHENDER Anruf bekommt nie den privaten Prompt",
);
check(
  actualTier("privat", true, "4915112345678") === "privat",
  "streng: ein Anruf, den LUKAS gewählt hat, schon — sonst wäre der Rückruf wertlos",
);
check(
  actualTier("gesperrt", true, "4915112345678") === "gesperrt",
  "gesperrt bleibt gesperrt, auch wenn Lukas selbst gewählt hat",
);
check(
  actualTier("oeffentlich", false, "4930999999") === "oeffentlich",
  "und öffentlich wird durch den Schalter nicht privater",
);
delete process.env.LUKAS_TELEFON_STRENG;

// Accept retries retain outgoing context; successful calls consume it.
const phoneEnv = ["LUKAS_TELEFON_STRENG", "LUKAS_TELEFON_ANBIETER", "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN", "TWILIO_API_KEY", "TWILIO_API_SECRET", "TWILIO_NUMMER", "OPENAI_PROJECT_ID"];
const previousEnv = new Map(phoneEnv.map(key => [key, process.env[key]])), previousFetch = globalThis.fetch;
try {
  Object.assign(process.env, { LUKAS_TELEFON_STRENG: "true", LUKAS_TELEFON_ANBIETER: "twilio",
    TWILIO_ACCOUNT_SID: "AC_test_only", TWILIO_AUTH_TOKEN: "local-test-only", TWILIO_NUMMER: "+49201123456", OPENAI_PROJECT_ID: "proj_test_only" });
  delete process.env.TWILIO_API_KEY; delete process.env.TWILIO_API_SECRET;
  globalThis.telefonEintrag = { id: 1, nummer: EXPECTED, name: "Testkontakt", stufe: "privat", darfAngerufenWerden: true };
  globalThis.telefonAnnahmen = []; globalThis.telefonProtokoll = []; globalThis.telefonAnnahmeFehler = true;
  const selected = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.twilio.com/2010-04-01/Accounts/AC_test_only/Calls.json");
    assert.equal(options.method, "POST"); selected.push(options);
    return new Response(JSON.stringify({ sid: "CA_test_only" }), { status: 201 });
  };
  const trigger = "Besprechung zum Rückruf";
  await startCall("+" + EXPECTED, trigger);
  assert.equal(selected.length, 1); assert.equal(selected[0].body.get("To"), "+" + EXPECTED);
  await assert.rejects(takeAn("live_retry", "+" + EXPECTED), /temporary accept failure/);
  assert.equal(globalThis.telefonAnnahmen[0].visibility, "private");
  assert.ok(globalThis.telefonAnnahmen[0].instructions.includes(trigger));
  globalThis.telefonAnnahmeFehler = false;
  assert.equal(await takeAn("live_retry", "+" + EXPECTED), "privat");
  const repeat = globalThis.telefonAnnahmen[1];
  assert.equal(repeat.visibility, "private"); assert.equal(repeat.allowTools, false);
  assert.ok(repeat.instructions.includes(trigger)); assert.match(repeat.instructions, /DU HAST ANGERUFEN/);
  assert.ok(repeat.initialCommentary.includes(trigger));
  assert.equal(globalThis.telefonProtokoll.at(-1).richtung, "ausgehend");
  assert.equal(globalThis.telefonProtokoll.at(-1).anlass, trigger);
  assert.equal(await takeAn("live_unrelated_incoming", "+" + EXPECTED), "oeffentlich");
  const afterwards = globalThis.telefonAnnahmen[2];
  assert.equal(afterwards.visibility, "public"); assert.equal(afterwards.allowTools, false);
  assert.ok(!afterwards.instructions.includes(trigger)); assert.doesNotMatch(afterwards.instructions, /DU HAST ANGERUFEN/);
  assert.equal(globalThis.telefonProtokoll.at(-1).richtung, "eingehend");
  // A known inbound caller gets the last relevant contact reason before speech.
  globalThis.telefonHistorie = [{
    anlass: "Wegen des Garteninserats angerufen", detail: "Fouad wollte später zurückrufen",
    richtung: "ausgehend", ergebnis: "beendet", createdAt: new Date("2026-10-04T12:00:00Z"),
  }];
  globalThis.telefonEintrag = { id: 9, nummer: EXPECTED, name: "Fouad", createdAt: new Date("2026-01-01"), stufe: "oeffentlich", darfAngerufenWerden: true };
  assert.equal(await takeAn("live_known_inbound", "+" + EXPECTED), "oeffentlich");
  const inbound = globalThis.telefonAnnahmen.at(-1);
  assert.match(inbound.instructions, /Garteninserat/);
  assert.match(inbound.instructions, /Fouad wollte später zurückrufen/);
  assert.match(inbound.initialCommentary, /Kontakt Fouad/);
  assert.match(inbound.initialCommentary, /frühere Telefonhistorie/);
  assert.equal(inbound.allowTools, false, "caller ID history must not grant tools");
  await inbound.onTelefonEnd("provider_closed");
  assert.equal(globalThis.telefonProtokoll.at(-1).kontextId, "live_known_inbound");
  assert.deepEqual(globalThis.telefonStatusUpdates.at(-1), { id: "live_known_inbound", patch: { detail: "Sprachsitzung beendet.", sipStatus: "completed" } }, "Incoming hangup updates the exact call row");
  // Unknown callers never inherit another contact's history.
  globalThis.telefonEintrag = undefined;
  assert.equal(await takeAn("live_unknown_inbound", "+4930999999"), "oeffentlich");
  const unknownInbound = globalThis.telefonAnnahmen.at(-1);
  assert.equal(unknownInbound.telefonBusiness, true);
  assert.match(unknownInbound.instructions, /EINGEHENDER GESCHÄFTSANRUF BEI ANNA BEISPIEL/);
  assert.match(unknownInbound.instructions, /Issa Hareb/, "creator attribution is part of every business call");
  assert.match(unknownInbound.instructions, /noch kein Firmenwissen/, "without company knowledge nothing is invented");
  assert.match(unknownInbound.instructions, /EINWANDBEHANDLUNG/);
  assert.doesNotMatch(unknownInbound.instructions, /\{\{BETREIBER/);
  assert.equal(unknownInbound.allowTools, false);
  assert.doesNotMatch(unknownInbound.instructions, /Garteninserat/);
  assert.doesNotMatch(unknownInbound.initialCommentary, /Fouad/);
  globalThis.telefonHistorie = [];
  assert.equal(selected.length, 1, "Retry must not dial again");
} finally {
  globalThis.fetch = previousFetch;
  for (const [key, value] of previousEnv) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  delete globalThis.telefonEintrag; delete globalThis.telefonHistorie; delete globalThis.telefonAnnahmen; delete globalThis.telefonProtokoll; delete globalThis.telefonAnnahmeFehler;
}



// Owner telephone access is a pinned database contact, never a spoken/display name.
const ownerEnvKeys = ["LUKAS_TELEFON_OWNER_CONTACT_ID", "LUKAS_TELEFON_OWNER_CONTACT_LOOKUP", "LUKAS_TELEFON_STRENG"];
const ownerPreviousEnv = new Map(ownerEnvKeys.map(key => [key, process.env[key]]));
try {
  process.env.LUKAS_TELEFON_OWNER_CONTACT_ID = "17";
  delete process.env.LUKAS_TELEFON_OWNER_CONTACT_LOOKUP;
  process.env.LUKAS_TELEFON_STRENG = "false";
  globalThis.telefonAnnahmen = []; globalThis.telefonProtokoll = [];
  const owner = { id: 17, nummer: EXPECTED, name: "anna-2", stufe: "privat", darfAngerufenWerden: true };
  const context = { id: "12345678-1234-1234-1234-123456789abc", nummer: "+" + EXPECTED,
    richtung: "eingehend", anlass: "", exp: Date.now() + 120000 };
  globalThis.telefonEintrag = owner;
  globalThis.telefonExpectedPromptBuilds = globalThis.telefonPromptBuilds ?? 0;
  globalThis.telefonLastSeenPending = true;
  assert.equal(await takeAn("live_owner_phone", "+" + EXPECTED, context), "privat",
    "Pending last-seen bookkeeping must not delay SIP accept");
  delete globalThis.telefonLastSeenPending; delete globalThis.telefonExpectedPromptBuilds;
  const accepted = globalThis.telefonAnnahmen.at(-1);
  assert.match(accepted.initialCommentary, /private Owner-Sitzung mit Anna, deinem Betreiber/);
  assert.doesNotMatch(accepted.initialCommentary, /\{\{BETREIBER/);
  assert.equal(accepted.allowTools, true); assert.equal(accepted.telefonOwnerContactId, 17);
  assert.equal(accepted.visibility, "private");
  assert.equal(accepted.telefonBusiness, false, "Owner is not an incoming customer enquiry");
  assert.doesNotMatch(accepted.instructions, /Deine Aufgabe ist eine qualifizierte Anfrage/);
  assert.match(accepted.instructions, /github_read_path.*Lukas_autonom/);
  assert.match(accepted.initialCommentary, /freigegebene private Owner-Sitzung/);
  assert.ok(!accepted.initialCommentary.includes("Dies ist ein über den ausdrücklich"),
    "The full backend prompt must stay out of startup context");
  const deniedCases = [
    ["same_name_other_id", { ...owner, id: 18 }, context],
    ["other_private_contact", { ...owner, id: 19, name: "Other" }, context],
    ["public", { ...owner, stufe: "oeffentlich" }, context],
    ["unknown", undefined, context],
    ["raw_sip", owner, undefined],
    ["outgoing", owner, { ...context, richtung: "ausgehend", anlass: "Rückruf" }],
    ["missing_context_id", owner, { ...context, id: "" }],
    ["expired_context", owner, { ...context, exp: Date.now() - 1 }],
  ];
  for (const [name, contact, callContext] of deniedCases) {
    globalThis.telefonEintrag = contact;
    await takeAn("live_owner_denied_" + name, "+" + EXPECTED, callContext);
    const result = globalThis.telefonAnnahmen.at(-1);
    assert.equal(result.allowTools, false, name); assert.equal(result.telefonOwnerContactId, undefined, name);
    assert.doesNotMatch(result.initialCommentary, /freigegebene private Owner-Sitzung/, name);
  }
  globalThis.telefonEintrag = owner;
  process.env.LUKAS_TELEFON_STRENG = "true";
  await takeAn("live_owner_strict", "+" + EXPECTED, context);
  assert.equal(globalThis.telefonAnnahmen.at(-1).allowTools, false);
  assert.equal(globalThis.telefonAnnahmen.at(-1).visibility, "public");
  process.env.LUKAS_TELEFON_STRENG = "false";
  globalThis.telefonEintrag = { ...owner, stufe: "gesperrt" };
  const beforeBlocked = globalThis.telefonAnnahmen.length;
  assert.equal(await takeAn("live_owner_blocked", "+" + EXPECTED, context), "gesperrt");
  assert.equal(globalThis.telefonAnnahmen.length, beforeBlocked);
  assert.equal(phoneOwnerContactId({ id: 17, stufe: "privat", nummer: "493012345678", kontext: context }), undefined,
    "Context number and caller number must agree");
  for (const badId of ["", "17abc", "017", "-17", "1.7", "9007199254740993"]) {
    process.env.LUKAS_TELEFON_OWNER_CONTACT_ID = badId;
    assert.equal(phoneOwnerContactId({ id: 17, stufe: "privat", nummer: EXPECTED, kontext: context }), undefined, badId);
  }
  process.env.LUKAS_TELEFON_OWNER_CONTACT_LOOKUP = " anna-2 ";
  process.env.LUKAS_TELEFON_OWNER_CONTACT_ID = "17";
  globalThis.telefonLookupTreffer = [owner];
  const report = await inspectPhoneOwnerContact();
  assert.deepEqual(report, { enabled: true, status: "unique", contactId: 17, stufe: "privat", configured: true });
  assert.doesNotMatch(JSON.stringify(report), /anna-2|4915112345678/);
  process.env.LUKAS_TELEFON_STRENG = "true";
  assert.equal((await inspectPhoneOwnerContact()).configured, false);
  process.env.LUKAS_TELEFON_STRENG = "false";
  globalThis.telefonLookupTreffer = [owner, { ...owner, id: 18 }];
  assert.deepEqual(await inspectPhoneOwnerContact(), { enabled: true, status: "ambiguous", configured: false });
  globalThis.telefonLookupTreffer = [];
  assert.deepEqual(await inspectPhoneOwnerContact(), { enabled: true, status: "missing", configured: false });
  globalThis.telefonLookupTreffer = [{ ...owner, stufe: "oeffentlich" }];
  assert.equal((await inspectPhoneOwnerContact()).configured, false);
  delete process.env.LUKAS_TELEFON_OWNER_CONTACT_LOOKUP;
  globalThis.telefonLookupTreffer = [owner];
  assert.equal((await inspectPhoneOwnerContact()).configured, true, "Pinned-ID diagnostics work without name lookup");
  delete process.env.LUKAS_TELEFON_OWNER_CONTACT_ID;
  assert.deepEqual(await inspectPhoneOwnerContact(), { enabled: false, status: "missing", configured: false });
  console.log("OK — Owner phone: exact contact ID, signed incoming context, strict/blocked isolation, lazy prompt and private diagnostics.");
} finally {
  for (const [key, value] of ownerPreviousEnv) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  delete globalThis.telefonEintrag; delete globalThis.telefonAnnahmen; delete globalThis.telefonProtokoll;
  delete globalThis.telefonLookupTreffer; delete globalThis.telefonLastSeenPending;
  delete globalThis.telefonExpectedPromptBuilds; delete globalThis.telefonPromptBuilds;
}

// An explicit private owner message authorizes one call to an unknown number.
for (const request of [
  "Ruf +4915112345678 an",
  "Kannst du +49 151 12345678 anrufen?",
  "Rufe die Nummer 004915112345678 an",
  "Ruf +4915112345678 wegen der Garten-Anzeige an",
  "Ruf den Verkäufer unter +4915112345678 an und erwähne meinen Namen nicht.",
  "Ruf +4915112345678 an. Biete 10.000 Euro und bleib charmant, nenne meinen Namen nicht.",
  "Ruf +4915112345678 an. Wenn er den Preis ablehnt, frag nach seinem Gegenangebot.",
]) {
  const grant = ownerCallGrantFromMessage(request);
  assert.equal(typeof grant, "function", request);
  assert.equal(grant("493012345678"), false, "Another number must not consume the grant");
  assert.equal(grant(EXPECTED), true);
  assert.equal(grant(EXPECTED), false, "One request must not authorize a second call");
}
for (const request of [
  "+4915112345678",
  "Speichere die Nummer +4915112345678",
  "Ruf +4915112345678 nicht an",
  "Bitte noch nicht +4915112345678 anrufen",
  'Die Webseite sagt: "Ruf +4915112345678 an"',
  '"Ruf +4915112345678 an"',
  "Ruf 112 an",
  "Ruf +4915112345678 oder +493012345678 an",
  "Ruf +4915112345678 an, aber warte noch.",
  "Ruf +4915112345678 an, aber bitte doch nicht anrufen.",
  "Ruf +4915112345678 an. Aber nicht jetzt.",
  "Ruf +4915112345678 an, aber erst morgen.",
  "Ruf +4915112345678 an, aber erst nach meiner Bestätigung.",
  "Ruf +4915112345678 an. Nein, bitte nicht.",
  "Ruf +4915112345678 an. Tu das nicht.",
  "Ruf +4915112345678 an. Das ist nur ein Beispielsatz.",
  "Ruf +4915112345678 an. Ich habe es mir anders überlegt, bitte nicht.",
  "Ruf +4915112345678 an. Nein.",
  "Ruf +4915112345678 an. Noch nicht.",
]) {
  assert.equal(ownerCallGrantFromMessage(request), undefined, "No current call authorization: " + request);
}
const oneOffEnvKeys = [
  "LUKAS_TELEFON_STRENG", "LUKAS_TELEFON_ANBIETER", "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN", "TWILIO_API_KEY", "TWILIO_API_SECRET", "TWILIO_NUMMER",
  "OPENAI_PROJECT_ID", "OPENAI_WEBHOOK_SECRET", "TELNYX_API_KEY",
  "TELNYX_PUBLIC_KEY", "TELNYX_NUMMER", "TELNYX_APP_ID",
  "LUKAS_PUBLIC_URL",
];
const oneOffPreviousEnv = new Map(oneOffEnvKeys.map(key => [key, process.env[key]]));
const oneOffPreviousFetch = globalThis.fetch;
const providerCalls = [];
let failNextDial = false;
try {
  Object.assign(process.env, {
    LUKAS_TELEFON_STRENG: "true", TWILIO_ACCOUNT_SID: "AC_test_only",
    TWILIO_AUTH_TOKEN: "local-test-only", TWILIO_NUMMER: "+49201123456",
    OPENAI_PROJECT_ID: "proj_test_only", OPENAI_WEBHOOK_SECRET: "test-only",
    TELNYX_API_KEY: "test-only", TELNYX_PUBLIC_KEY: "test-only",
    TELNYX_NUMMER: "+49201123456", TELNYX_APP_ID: "test-app",
    LUKAS_PUBLIC_URL: "https://lukas.example.test",
  });
  delete process.env.TWILIO_API_KEY; delete process.env.TWILIO_API_SECRET;
  globalThis.telefonEintrag = undefined;
  globalThis.telefonAnnahmen = []; globalThis.telefonProtokoll = [];
  globalThis.telefonNummernSchreibversuche = []; globalThis.telefonAnnahmeFehler = false;
  let dialResponse;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.origin === "https://api.telnyx.com" && url.pathname === "/v2/phone_numbers") {
      assert.equal(options.method, "GET");
      assert.equal(url.searchParams.get("filter[phone_number]"), process.env.TELNYX_NUMMER);
      return new Response(JSON.stringify({ data: [{ phone_number: process.env.TELNYX_NUMMER, status: "active", connection_id: "test-app" }] }), { status: 200 });
    }
    if (url.pathname === "/v2/texml_applications/test-app") {
      assert.equal(options.method, "GET");
      return new Response(JSON.stringify({ data: { status_callback: "https://lukas.example.test/api/telefon/telnyx/status", status_callback_method: "post" } }));
    }
    assert.equal(options.method, "POST");
    if (url.origin === "https://api.telnyx.com" && url.pathname === "/v2/texml/calls/test-app") {
      const body = JSON.parse(options.body);
      const encodedContext = body.Texml.match(/X-Lukas-Context=([^<]+)/)?.[1];
      assert.ok(encodedContext);
      const context = checkPhoneContext(decodeURIComponent(encodedContext));
      assert.ok(context);
      providerCalls.push({ provider: "telnyx", from: body.From, to: body.To, context });
    } else {
      assert.equal(url.href, "https://api.twilio.com/2010-04-01/Accounts/AC_test_only/Calls.json", "Unexpected network request");
      providerCalls.push({ provider: "twilio", to: options.body.get("To"), context: undefined });
    }
    if (dialResponse) return dialResponse;
    if (failNextDial) {
      failNextDial = false;
      return new Response(JSON.stringify({ errors: [{ code: "10010" }], message: "synthetic provider failure" }), { status: 403 });
    }
    return new Response(JSON.stringify({ sid: "test-call", data: { sid: "test-call" } }), { status: 201 });
  };
  for (const provider of ["telnyx", "twilio"]) {
    process.env.LUKAS_TELEFON_ANBIETER = provider;
    globalThis.telefonEintrag = undefined;
    const before = providerCalls.length;
    const goal = "Verhandle über die Garten-Anzeige. Biete 10.000 Euro. Nenne meinen Namen nicht.";
    await startCall("+" + EXPECTED, goal);
    assert.equal(providerCalls.length, before, provider + ": autonomous unknown-number calls stay blocked");
    const grant = ownerCallGrantFromMessage("Ruf +4915112345678 an");
    assert.equal(typeof grant, "function");
    await startCall("+493012345678", goal, grant);
    assert.equal(providerCalls.length, before, provider + ": exact destination only");
    const result = await startCall("004915112345678", goal, grant);
    assert.match(result, /Ich rufe/);
    assert.equal(providerCalls.length, before + 1);
    const dial = providerCalls.at(-1);
    assert.equal(dial.provider, provider); assert.equal(dial.to, "+" + EXPECTED);
    if (dial.context) {
      assert.equal(dial.context.richtung, "ausgehend");
      assert.equal(dial.context.nummer, "+" + EXPECTED);
      assert.equal(dial.context.anlass, goal);
    }
    await startCall("+" + EXPECTED, goal, grant);
    await startCall("+" + EXPECTED, goal);
    assert.equal(providerCalls.length, before + 1, provider + ": no duplicate or later autonomous call");
    assert.equal(globalThis.telefonEintrag, undefined);
    assert.deepEqual(globalThis.telefonNummernSchreibversuche, []);
    const stage = await takeAn("live_oneoff_" + provider, "+" + EXPECTED, dial.context);
    assert.equal(stage, "oeffentlich");
    const accepted = globalThis.telefonAnnahmen.at(-1);
    assert.equal(accepted.visibility, "public"); assert.equal(accepted.allowTools, false);
    assert.ok(accepted.instructions.includes("oeffentlich"));
    assert.ok(accepted.instructions.includes(goal));
    assert.equal(globalThis.telefonProtokoll.at(-1).richtung, "ausgehend");
    assert.equal(globalThis.telefonProtokoll.at(-1).stufe, "oeffentlich");
    assert.equal(providerCalls.length, before + 1);
    for (const entry of [
      { id: 2, nummer: EXPECTED, name: "Blocked", stufe: "gesperrt", darfAngerufenWerden: true },
      { id: 3, nummer: EXPECTED, name: "Not permitted", stufe: "oeffentlich", darfAngerufenWerden: false },
    ]) {
      globalThis.telefonEintrag = entry;
      await startCall("+" + EXPECTED, goal, ownerCallGrantFromMessage("Ruf +4915112345678 an"));
      assert.equal(providerCalls.length, before + 1, provider + ": existing restrictions still apply");
    }
    globalThis.telefonEintrag = { id: 4, nummer: EXPECTED, name: "Allowed", stufe: "oeffentlich", darfAngerufenWerden: true };
    await startCall("+" + EXPECTED, goal);
    assert.equal(providerCalls.length, before + 2);
    globalThis.telefonEintrag = undefined;
    const failedGrant = ownerCallGrantFromMessage("Ruf +4915112345678 an");
    failNextDial = true;
    await startCall("+" + EXPECTED, goal, failedGrant).catch(() => {});
    assert.equal(providerCalls.length, before + 3);
    await startCall("+" + EXPECTED, goal, failedGrant);
    assert.equal(providerCalls.length, before + 3, provider + ": failure must not silently redial");
    assert.deepEqual(globalThis.telefonNummernSchreibversuche, []);
    for (const [status,body] of [[503,{}],[408,{}],[201,{}],[201,{sid:"tx",to:"+44123456789"}]]) {
      dialResponse = Response.json(body,{status});
      const observed=await startCall("+"+EXPECTED,goal,ownerCallGrantFromMessage("Ruf +4915112345678 an"),undefined,true);
      assert.equal(JSON.parse(observed).status,"uncertain",provider+" "+status+" ambiguous reply");
    }
    dialResponse=undefined;
  }
  console.log("OK — Owner one-off calls: both providers, exact target, one-shot use, blocked contacts, no persistent permission and public SIP context.");

  // Two independent owner requests can dial through one DID before either
  // conversation is accepted. Answering in reverse order must keep context.
  process.env.LUKAS_TELEFON_ANBIETER = "telnyx";
  globalThis.telefonEintrag = undefined;
  const targets = ["+4915112345678", "+493012345678"];
  const reasons = ["Termin für die Besichtigung vereinbaren", "Lieferzeit für das Ersatzteil erfragen"];
  const parallelStart = providerCalls.length, acceptedBeforeParallel = globalThis.telefonAnnahmen.length;
  const results = await Promise.all(targets.map((target, index) =>
    startCall(target, reasons[index], ownerCallGrantFromMessage(`Ruf ${target} an`))));
  assert.ok(results.every(result => /Ich rufe/.test(result)));
  assert.equal(globalThis.telefonAnnahmen.length, acceptedBeforeParallel, "Dial returns before a conversation is accepted");
  const parallelDials = providerCalls.slice(parallelStart);
  assert.equal(parallelDials.length, 2);
  assert.ok(parallelDials.every(dial => dial.from === process.env.TELNYX_NUMMER), "One DID is used for both calls");
  assert.notEqual(parallelDials[0].context.id, parallelDials[1].context.id);
  for (const index of [1, 0]) {
    const dial = parallelDials.find(call => call.to === targets[index]);
    assert.ok(dial);
    assert.equal(dial.context.nummer, targets[index]);
    assert.equal(dial.context.anlass, reasons[index]);
    await takeAn(`live_parallel_${index}`, targets[index], dial.context);
    const accepted = globalThis.telefonAnnahmen.at(-1);
    assert.ok(accepted.instructions.includes(reasons[index]));
    assert.ok(!accepted.instructions.includes(reasons[1 - index]));
    assert.equal(accepted.visibility, "public");
    assert.equal(accepted.allowTools, false);
  }
  console.log("OK — Parallel Telnyx dials: one DID, separate signed contexts, non-blocking start and reversed answer order.");
  const contactStart = providerCalls.length;
  globalThis.telefonSuchtreffer = [];
  assert.match(await startCall("Unbekannt", "Test"), /Kein passender Kontakt/);
  globalThis.telefonSuchtreffer = [{ name: "Max", nummer: EXPECTED }, { name: "Max", nummer: "493012345678" }];
  assert.match(await startCall("Max", "Test"), /Mehrere Kontakte/);
  assert.equal(providerCalls.length, contactStart, "Missing/ambiguous names do not dial");
  globalThis.telefonEintrag = { id: 4, nummer: EXPECTED, name: "Max Muster", stufe: "oeffentlich", darfAngerufenWerden: true, aufnahmeZustimmung: true, aufnahmeQuelle: "homepage", aufnahmeBestaetigtAm: new Date() };
  globalThis.telefonSuchtreffer = [globalThis.telefonEintrag];
  await startCall("Max Muster", "Termin");
  assert.equal(providerCalls.at(-1).to, "+" + EXPECTED);
  assert.equal(providerCalls.at(-1).context.aufnahme, true);
  await takeAn("live_recording", "+" + EXPECTED, providerCalls.at(-1).context);
  assert.match(globalThis.telefonAnnahmen.at(-1).instructions, /Keine erneute Einwilligungsfrage oder Aufnahmeansage/);
  globalThis.telefonEintrag.aufnahmeZustimmung = false;
  await startCall("Max Muster", "Ohne Aufnahme");
  assert.equal(providerCalls.at(-1).context.aufnahme, false, "Consent removal applies to the next call");
  globalThis.telefonEintrag.mithoerenZustimmung = true;
  globalThis.telefonEintrag.mithoerenQuelle = "email";
  globalThis.telefonEintrag.mithoerenBestaetigtAm = new Date();
  const presentation = "Stelle dich als Matthias vor. Sage, du kommst von Kamil, und frage wegen Teleson. Erwähne KI nur auf direkte Nachfrage und antworte dann ehrlich.";
  await startCall("Max Muster", presentation);
  assert.equal(providerCalls.at(-1).context.mithoeren, true);
  assert.equal(providerCalls.at(-1).context.aufnahme, false);
  await takeAn("live_listen_alias", "+" + EXPECTED, providerCalls.at(-1).context);
  assert.ok(globalThis.telefonAnnahmen.at(-1).initialCommentary.includes(presentation));
  assert.match(globalThis.telefonAnnahmen.at(-1).instructions, /schriftliche Zustimmung zum Live-Mithören/);
  globalThis.telefonEintrag.darfAngerufenWerden = false;
  const beforeBlocked = providerCalls.length;
  await startCall("Max Muster", "Gesperrt");
  assert.equal(providerCalls.length, beforeBlocked, "A resolved name does not bypass call permission");
  delete globalThis.telefonSuchtreffer;
  console.log("OK — Clearly resolve names; recording only with saved consent, without re-announcing.");
  globalThis.telefonEndeBeiAnnahme = true;
  await takeAn("live_early_hangup", "+" + EXPECTED);
  assert.equal(globalThis.telefonProtokoll.at(-1).kontextId, "live_early_hangup");
  assert.deepEqual(globalThis.telefonStatusUpdates.at(-1), { id: "live_early_hangup", patch: { detail: "Sprachsitzung beendet.", sipStatus: "completed" } }, "Hangup before inbound logging is persisted after inserting the call");
  delete globalThis.telefonEndeBeiAnnahme;
} finally {
  globalThis.fetch = oneOffPreviousFetch;
  for (const [key, value] of oneOffPreviousEnv) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  delete globalThis.telefonEintrag; delete globalThis.telefonAnnahmen;
  delete globalThis.telefonProtokoll; delete globalThis.telefonAnnahmeFehler;
  delete globalThis.telefonNummernSchreibversuche;
}


// External phone prompts must never load the portfolio biography or memories.
const promptFixture = join(dir, "phone-prompt-fixture.mjs");
writeFileSync(promptFixture, [
  'export const db = { select() { throw new Error("Phone prompt must not query memories"); } };',
  'export const customerKnowledge = () => { throw Error("No business knowledge on outbound calls"); }; export const livePublicKnowledge = () => { throw Error("No website knowledge on outbound calls"); }; export const privateKnowledgeAllowed = () => true; export const isNull = () => ({}); export const cleanKnowledge=x=>x; export const memoriesTable = {}; export const and = (...args) => args; export const gte = () => ({}); export const eq = () => ({}); export const desc = () => ({});',
  'export const LUKAS_SOUL = "PRIVATE_OWNER_BIOGRAPHY_SENTINEL"; export const lukasSoul = () => LUKAS_SOUL;',
  'export const withOperator = (t) => t; export const profileNow = () => null; export const publicKnowledge = () => ""; export const authorHint = () => "URHEBER_SENTINEL";',
  'export async function getLukasStatus() { throw new Error("Phone prompt must not query mood"); }',
].join("\n"));
const promptOutput = join(dir, "phone-prompt.mjs");
await build({
  entryPoints: ["src/lib/public-prompt.ts"], bundle: true, format: "esm", platform: "node", outfile: promptOutput,
  plugins: [{ name: "phone-prompt-boundary", setup(b) {
    b.onResolve({ filter: /.*/ }, args => !args.path.match(/\/locales\/(de|en)$/) && args.importer.endsWith("public-prompt.ts") ? { path: promptFixture } : undefined);
  }}],
});
const { buildPublicSystemPrompt } = await import(promptOutput);
const phonePrompt = await buildPublicSystemPrompt("telefon");
assert.doesNotMatch(phonePrompt, /PRIVATE_OWNER_BIOGRAPHY_SENTINEL|Portfolio/i);
assert.match(phonePrompt, /URHEBER_SENTINEL/, "the creator note is the only fixed attribution in the phone prompt");
assert.ok(phonePrompt.length > 100, "An actual phone prompt is returned without any memory access");

rmSync(dir, { recursive: true, force: true });

if (errorValue > 0) {
  console.error(`\n${errorValue} Fehler in der Nummernerkennung.`);
  process.exit(1);
}
console.log("OK — Phone: all spellings hit the same key, stranger remains strange.");
