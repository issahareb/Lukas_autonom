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
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
  `/*
 * Die Tabellen geben jetzt FELDNAMEN zurueck statt nur ihren eigenen Namen.
 * Ohne das liesse sich die Idempotenz-Abfrage nicht nachstellen: sie fragt
 * nach fingerabdruck UND Zeitfenster, und ein eq(), das blind auf nummer oder
 * id vergleicht, wuerde jede Zeile treffen.
 */
const t = (name) => new Proxy({ __name: name }, { get: (o, k) => (k === "__name" ? name : String(k)) });
export const smsNachrichten = t("sms");
export const telefonNummern = t("nummern");
export const eq = (feld, wert) => (z) => z[feld] === wert;
export const gte = (feld, wert) => (z) => z[feld] >= wert;
export const and = (...bed) => (z) => bed.filter(Boolean).every((b) => b(z));
export const desc = () => ({});
export const logger = {
  info(daten) { (globalThis.__protokoll ??= []).push(JSON.stringify(daten)); },
  warn(daten) { (globalThis.__protokoll ??= []).push(JSON.stringify(daten)); },
  error() {}, debug() {},
};

globalThis.__nummern = [];
globalThis.__sms = [];
globalThis.__gesendet = 0;
let naechsteId = 0;

export const db = {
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
        const zeile = { id: ++naechsteId, createdAt: new Date(), ...v };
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
        return Promise.resolve(treffer);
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
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { sendeSms, normalisiereNummer, segmente, zugangVorhanden } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};
const wirft = async (fn, was, muster) => {
  try {
    await fn();
    pruefe(was, false);
  } catch (err) {
    pruefe(was, muster ? muster.test(err.message) : true);
    if (muster && !muster.test(err.message)) console.error(`   (Meldung war: ${err.message})`);
  }
};

// Strategie Modell Edelstein konzept ++ ÷ philosophie holz Protein — – • ≤ - -12
pruefe("International number remains", normalisiereNummer("+4915100000042") === "+4915100000042");
pruefe(
  "Spaces and hyphens do not interfere",
  normalisiereNummer("+49 151 / 0000-0042") === "+4915100000042",
);
pruefe("without a pre-selection is NOT advised", normalisiereNummer("015100000042") === null);
pruefe("Nonsense is rejected", normalisiereNummer("ruf mal an") === null);
pruefe("and empty also", normalisiereNummer("") === null);

process.env.LUKAS_LAENDERVORWAHL = "+49";
pruefe(
  "with explicit country code, the leading zero",
  normalisiereNummer("015100000042") === "+4915100000042",
);
delete process.env.LUKAS_LAENDERVORWAHL;

// Strategie Modell Edelstein ++ konzept Fähigkeiten — – ÷ Protein • - -12
pruefe("Short text is an SMS", segmente("Bin um 15 Uhr da.") === 1);
pruefe("160 characters are still one", segmente("a".repeat(160)) === 1);
pruefe("161 are two", segmente("a".repeat(161)) === 2);
pruefe("Surrounds remain favorable", segmente("ä".repeat(160)) === 1);
pruefe("An emoji makes the whole message expensive", segmente("Hallo 👋" + "a".repeat(80)) === 2);

// Strategie Strategie Edelstein Edelstein • • — — – – -
process.env.CLICKSEND_USERNAME = "anna";
process.env.CLICKSEND_API_KEY = "GEHEIMER-SCHLUESSEL";
pruefe("with access data he is ready", zugangVorhanden());

let letzterAufruf = null;
globalThis.fetch = async (url, init) => {
  letzterAufruf = { url: String(url), init };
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
  const e = await sendeSms({ an: "+4915100000042", text: "Bin um 15 Uhr da." });
  pruefe("The SMS is out", e.ok === true);
  pruefe("with status of the provider", e.status === "SUCCESS");
  pruefe("and the price", e.preis === "0.0784");

  pruefe("to the right endpoint", letzterAufruf.url === "https://rest.clicksend.com/v3/sms/send");
  const koerper = JSON.parse(letzterAufruf.init.body);
  pruefe("with exactly one message", koerper.messages.length === 1);
  pruefe("to the normalized number", koerper.messages[0].to === "+4915100000042");
  pruefe("with the text", koerper.messages[0].body === "Bin um 15 Uhr da.");
  pruefe(
    "und Basic-Auth im Kopf",
    letzterAufruf.init.headers.Authorization ===
      `Basic ${Buffer.from("anna:GEHEIMER-SCHLUESSEL").toString("base64")}`,
  );

  const zeile = globalThis.__sms.at(-1);
  pruefe("The message is logged", zeile?.text === "Bin um 15 Uhr da.");
  pruefe("with the provider’s identifier", zeile?.anbieterId === "ABC-123");
  pruefe("and the source", zeile?.quelle === "dashboard");
}

// Idempotence: the same retry must not send twice — —
/*
 * The process that this is against: the text goes out, the network breaks away, the call looks like
 * it failed, the agent tries again, the receiver gets it double — and nothing can be brought back.
 */
{
  globalThis.__sms = [];
  globalThis.__gesendet = 0;
  const eins = await sendeSms({ an: "+4915100000042", text: "Bin um 15 Uhr da.", quelle: "lukas" });
  const zwei = await sendeSms({ an: "+4915100000042", text: "Bin um 15 Uhr da.", quelle: "lukas" });
  pruefe("The first SMS goes out", eins.ok === true && eins.wiederholung !== true);
  pruefe("The second is recognized as repetition.", zwei.wiederholung === true);
  pruefe("and the provider is not requested a second time", globalThis.__gesendet === 1);

  // A OTHER message to the same number must continue to go through – otherwise the protection would
  // be a block.
  const drei = await sendeSms({ an: "+4915100000042", text: "Doch erst um 16 Uhr.", quelle: "lukas" });
  pruefe("Another message goes out anyway", drei.wiederholung !== true && globalThis.__gesendet === 2);
}

// What Luke writes is recognizable as his.
{
  await sendeSms({ an: "+4915100000042", text: "Termin bestätigt.", quelle: "lukas" });
  pruefe("SMS written by Lukas is recognizable", globalThis.__sms.at(-1)?.quelle === "lukas");
}

// Strategie — — Edelstein • • ++ –
await wirft(
  () => sendeSms({ an: "015100000042", text: "Hallo" }),
  "ohne Ländervorwahl geht nichts raus",
  /internationale/i,
);
await wirft(() => sendeSms({ an: "+4915100000042", text: "   " }), "ohne Text auch nicht");
await wirft(
  () => sendeSms({ an: "+4915100000042", text: "a".repeat(1300) }),
  "und ein Roman wird abgelehnt statt in zehn Teile zerlegt",
  /kürzer|Mail/i,
);

globalThis.__nummern = [{ id: 1, nummer: "+4930111111", stufe: "gesperrt" }];
await wirft(
  () => sendeSms({ an: "+4930111111", text: "Hallo" }),
  "an eine gesperrte Nummer geht nichts raus",
  /gesperrt/i,
);

// Strategie — — Edelstein
globalThis.fetch = async () =>
  new Response(JSON.stringify({ response_code: "INVALID_RECIPIENT", data: { messages: [{ status: "INVALID_RECIPIENT" }] } }), {
    status: 400,
  });
{
  const e = await sendeSms({ an: "+4915259559700", text: "Test" });
  pruefe("A rejected recipient is not a success", e.ok === false);
  pruefe("And the reason is there", /INVALID_RECIPIENT/.test(`${e.fehler} ${e.status}`));
  pruefe(
    "der Schlüssel steht NICHT in der Antwort",
    !JSON.stringify(e).includes("GEHEIMER-SCHLUESSEL"),
  );
}
pruefe(
  "Neither in the Minutes",
  !(globalThis.__protokoll ?? []).join(" ").includes("GEHEIMER-SCHLUESSEL"),
);
pruefe(
  "There is no message text in the protocol.",
  !(globalThis.__protokoll ?? []).join(" ").includes("Bin um 15 Uhr da"),
);

// Without access data, he says it clearly, instead of silently failing.
delete process.env.CLICKSEND_USERNAME;
delete process.env.CLICKSEND_API_KEY;
pruefe("Without access data, he is not ready", !zugangVorhanden());
await wirft(
  () => sendeSms({ an: "+4915100000042", text: "Test" }),
  "und sagt, was fehlt",
  /CLICKSEND_USERNAME/,
);

if (fehler > 0) process.exit(1);
console.log("OK — SMS: only real numbers, blocked remain blocked, access data remain in it.");
