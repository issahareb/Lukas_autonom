// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the text message. A text message is gone once it's gone — no picking up, no trash, and it
 * ends up on a foreign phone in Anna's name. Therefore, the cases are recorded here in which an
 * error does not occur, but arrives at the recipient: 1. A number without a country code. "0171
 * 1234" is not an address, but a guess - and the SMS would go to someone. 2. A blocked number. It
 * would be absurd to turn someone down on the phone and then text them. 3. The credentials. They're
 * allowed to appear in the log and not in any error message — not even if the provider throws
 * something back. And the opposite direction, which is just as important: a normal message to a
 * normal number must go through, without requests.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".sms-check-"));
const out = join(dir, "sms.mjs");
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
  `/*
 * Expose field names so the idempotency query checks both the fingerprint and the time window.
 */
const t = (name) => new Proxy({ __name: name }, { get: (o, k) => (k === "__name" ? name : String(k)) });
export const smsNachrichten = t("sms");
export const inArray = (field, values) => (row) => values.includes(row[field]);
export const telefonNummern = t("nummern");
export const eq = (feld, wert) => (z) => z[feld] === wert;
export const gte = (feld, wert) => (z) => z[feld] >= wert;
export const and = (...bed) => (z) => bed.filter(Boolean).every((b) => b(z));
export const desc = () => ({});
let nextAction = 0;
export const mitAktionsbuch = async (tool,input,conversation,run) => run({actionId:++nextAction,assertLive(){}});
export const logger = {
  info(daten) { (globalThis.__protokoll ??= []).push(JSON.stringify(daten)); },
  warn(daten) { (globalThis.__protokoll ??= []).push(JSON.stringify(daten)); },
  error() {}, debug() {},
};

globalThis.__nummern = [];
globalThis.__sms = [];
globalThis.__gesendet = 0;
let naechsteId = 0;

export const pool = {connect: async () => { throw new Error('No database in this fixture'); }};
export const db = {
  transaction: (run) => run(db),
  select: () => ({
    from: (tab) => {
      const alle = tab.__name === "nummern" ? globalThis.__nummern : globalThis.__sms;
      const bau = (bed) => ({
        where: (b) => bau(b),
        orderBy: () => bau(bed),
        limit: async () => alle.filter((z) => (bed ? bed(z) : true)),
        then: (r) => Promise.resolve(alle.filter((z) => (bed ? bed(z) : true))).then(r),
      });
      return bau(null);
    },
  }),
  insert: () => ({
    values: (v) => ({
      returning: async () => {
        const zeile = { id: ++naechsteId, createdAt: new Date(), anbieterId: null, ...v };
        globalThis.__sms.push(zeile);
        return [zeile];
      },
    }),
  }),
  update: () => ({
    set: (werte) => ({
      where: (bed) => {
        const treffer = globalThis.__sms.filter((z) => (bed ? bed(z) : true));
        for (const z of treffer) Object.assign(z, werte);
        return Object.assign(Promise.resolve(treffer), { returning: async () => treffer });
      },
    }),
  }),
};
`,
);

await build({
  entryPoints: ["src/lib/sms.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|action-ledger)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
});

const { sendeSms: sendSms, normalisiereNummer: normalizeNumber, segmente: segments, zugangVorhanden: accessExisting } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};
const throws = async (fn, was, muster) => {
  try {
    await fn();
    check(was, false);
  } catch (err) {
    check(was, muster ? muster.test(err.message) : true);
    if (muster && !muster.test(err.message)) console.error(`   (Meldung war: ${err.message})`);
  }
};

// Checks
check("International number remains", normalizeNumber("+4915100000042") === "+4915100000042");
check(
  "Spaces and hyphens do not interfere",
  normalizeNumber("+49 151 / 0000-0042") === "+4915100000042",
);
check("without a pre-selection is NOT advised", normalizeNumber("015100000042") === null);
check("Nonsense is rejected", normalizeNumber("ruf mal an") === null);
check("and empty also", normalizeNumber("") === null);

process.env.LUKAS_LAENDERVORWAHL = "+49";
check(
  "with explicit country code, the leading zero",
  normalizeNumber("015100000042") === "+4915100000042",
);
delete process.env.LUKAS_LAENDERVORWAHL;

// The dashboard uses the same estimator as the sender.
check("An extension character needs a second septet", segments("a".repeat(159) + "€") === 2);
check("Never split an extension pair", segments("^".repeat(153)) === 3);
check("Never split a surrogate pair", segments("🎟".repeat(67)) === 3);
check("An empty draft has no segments", segments("") === 0);
check("Short text is an SMS", segments("Bin um 15 Uhr da.") === 1);
check("160 characters are still one", segments("a".repeat(160)) === 1);
check("161 are two", segments("a".repeat(161)) === 2);
check("Surrounds remain favorable", segments("ä".repeat(160)) === 1);
check("An emoji makes the whole message expensive", segments("Hallo 👋" + "a".repeat(80)) === 2);

// Checks
process.env.CLICKSEND_USERNAME = "anna";
process.env.CLICKSEND_API_KEY = "GEHEIMER-SCHLUESSEL";
check("with access data he is ready", accessExisting());

let lastCall = null;
globalThis.fetch = async (url, init) => {
  lastCall = { url: String(url), init };
  globalThis.__gesendet++;
  return new Response(
    JSON.stringify({
      http_code: 200,
      response_code: "SUCCESS",
      data: {
        messages: [{ status: "SUCCESS", message_id: "ABC-123", message_price: "0.0784" }],
        total_price: 0.0784,
        _currency: { currency_code: "EUR" },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};

{
  const e = await sendSms({ an: "+4915100000042", text: "Bin um 15 Uhr da." });
  check("The SMS is out", e.ok === true);
  check("with status of the provider", e.status === "SUCCESS");
  check("and the price", e.preis === "0.0784");

  check("to the right endpoint", lastCall.url === "https://rest.clicksend.com/v3/sms/send");
  const bodyValue = JSON.parse(lastCall.init.body);
  check("with exactly one message", bodyValue.messages.length === 1);
  check("to the normalized number", bodyValue.messages[0].to === "+4915100000042");
  check("with the text", bodyValue.messages[0].body === "Bin um 15 Uhr da.");
  check(
    "Basic Auth in your head",
    lastCall.init.headers.Authorization ===
      `Basic ${Buffer.from("anna:GEHEIMER-SCHLUESSEL").toString("base64")}`,
  );

  const line = globalThis.__sms.at(-1);
  check("The message is logged", line?.text === "Bin um 15 Uhr da.");
  check("with the provider’s identifier", line?.anbieterId === "ABC-123");
  check("and the source", line?.quelle === "dashboard");
}

// Idempotence: the same retry must not send twice — —
/*
 * The process that this is against: the text goes out, the network breaks away, the call looks like
 * it failed, the agent tries again, the receiver gets it double — and nothing can be brought back.
 */
{
  globalThis.__sms = [];
  globalThis.__gesendet = 0;
  const one = await sendSms({ an: "+4915100000042", text: "Bin um 15 Uhr da.", quelle: "lukas" });
  const two = await sendSms({ an: "+4915100000042", text: "Bin um 15 Uhr da.", quelle: "lukas" });
  check("The first SMS goes out", one.ok === true && one.wiederholung !== true);
  check("The second is recognized as repetition.", two.wiederholung === true);
  check("and the provider is not requested a second time", globalThis.__gesendet === 1);

  const mixed = await sendSms({ an: "+49 15100000042", text: " Bin um 15 Uhr da. ", quelle: "dashboard" });
  check("Changing the entry point never dispatches twice", mixed.wiederholung && globalThis.__gesendet === 1);

  // A different message must still go through.
  const three = await sendSms({ an: "+4915100000042", text: "Doch erst um 16 Uhr.", quelle: "lukas" });
  check("Another message goes out anyway", three.wiederholung !== true && globalThis.__gesendet === 2);
}

// What Lukas writes is recognizable as his.
{
  await sendSms({ an: "+4915100000042", text: "Termin bestätigt.", quelle: "lukas" });
  check("SMS written by Lukas is recognizable", globalThis.__sms.at(-1)?.quelle === "lukas");
}

// Checks
await throws(
  () => sendSms({ an: "015100000042", text: "Hallo" }),
  "ohne Ländervorwahl geht nichts raus",
  /internationale/i,
);
await throws(() => sendSms({ an: "+4915100000042", text: "   " }), "ohne Text auch nicht");
await throws(
  () => sendSms({ an: "+4915100000042", text: "a".repeat(1300) }),
  "und ein Roman wird abgelehnt statt in zehn Teile zerlegt",
  /kürzer|Mail/i,
);

globalThis.__nummern = [{ id: 1, nummer: "+4930111111", stufe: "gesperrt" }];
await throws(
  () => sendSms({ an: "+4930111111", text: "Hallo" }),
  "an eine gesperrte Nummer geht nichts raus",
  /gesperrt/i,
);

// Checks
globalThis.fetch = async () =>
  new Response(JSON.stringify({ response_code: "INVALID_RECIPIENT", data: { messages: [{ status: "INVALID_RECIPIENT" }] } }), {
    status: 400,
  });
{
  const e = await sendSms({ an: "+4915259559700", text: "Test" });
  check("A rejected recipient is not a success", e.ok === false);
  check("And the reason is there", /INVALID_RECIPIENT/.test(`${e.fehler} ${e.status}`));
  check(
    "The key is NOT in the answer",
    !JSON.stringify(e).includes("GEHEIMER-SCHLUESSEL"),
  );
}
check(
  "Neither in the Minutes",
  !(globalThis.__protokoll ?? []).join(" ").includes("GEHEIMER-SCHLUESSEL"),
);
check(
  "There is no message text in the protocol.",
  !(globalThis.__protokoll ?? []).join(" ").includes("Bin um 15 Uhr da"),
);

// Without access data, he says it clearly, instead of silently failing.
delete process.env.CLICKSEND_USERNAME;
delete process.env.CLICKSEND_API_KEY;
check("Without access data, he is not ready", !accessExisting());
await throws(
  () => sendSms({ an: "+4915100000042", text: "Test" }),
  "und sagt, was fehlt",
  /CLICKSEND_USERNAME/,
);

if (errorValue > 0) process.exit(1);
console.log("OK — SMS: only real numbers, blocked remain blocked, access data remain in it.");
