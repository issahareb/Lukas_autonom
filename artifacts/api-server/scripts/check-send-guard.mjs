// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// A delivery requires a durable reservation. Only a completed reservation
// may age out. The real database race runs in bench/regression/delivery-sql.mjs.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".versand-check-"));
const out = join(dir, "sperre.mjs");
const mock = join(dir, "db.mjs");

/*
 * The dummy replicates the ONLY INDEX — that's where the whole mechanism rests. Without it, this
 * would be a reading-then-writing, and two simultaneous moves would both get through.
 */
writeFileSync(
  mock,
  `globalThis.__zeilen = [];
globalThis.__dbKaputt = false;
const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const deliveryTable = t("versand");
export const eq = (f, w) => (z) => z[f] === w;
export const gte = (f, w) => (z) => new Date(z[f]).getTime() >= new Date(w).getTime();
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const db = {
  select: () => ({ from: () => ({ where: (b) => ({ limit: async () => {
    if (globalThis.__dbKaputt) throw new Error("DB weg");
    return globalThis.__zeilen.filter(b);
  } }) }) }),
  insert: () => ({ values: async (v) => {
    if (globalThis.__dbSchreibKaputt) {
      // Omit the error code to simulate an outage.
      throw new Error("Verbindung weg");
    }
    if (globalThis.__zeilen.some((z) => z.art === v.art && z.fingerabdruck === v.fingerabdruck)) {
      // Match the PostgreSQL error and SQLSTATE.
      const e = new Error("duplicate key value violates unique constraint");
      e.code = "23505";
      throw e;
    }
    globalThis.__zeilen.push({ ...v, createdAt: new Date() });
  } }),
  update: () => ({ set: (w) => ({ where: (b) => {
    /*
     * Evaluate the filter once. Updating created_at changes which rows match, so filtering twice would report zero affected rows.
     */
    const treffer = globalThis.__zeilen.filter(b);
    for (const z of treffer) Object.assign(z, w);
    const kette = Promise.resolve(treffer);
    kette.returning = () => Promise.resolve(treffer.map((z) => ({ id: z.id ?? 1 })));
    return kette;
  } }) }),
};
export const lt = (f, w) => (z) => new Date(z[f]).getTime() < new Date(w).getTime();
export const logger = { info(){}, warn(){}, error(){}, debug(){} };`,
);

await build({
  entryPoints: ["src/lib/send-guard.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } },
  ],
  logLevel: "silent",
});

const { nurEinmal: onlyOnce, fingerabdruck: fingerprint } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const key = (...t) => fingerprint(...t);

// 1st twice the same → once executed
globalThis.__zeilen = [];
{
  let ran = 0;
  const mail = key("kunde@example.com", "Angebot", "Anbei.");
  const one = await onlyOnce("email", mail, async () => {
    ran++;
    return "akzeptiert";
  });
  const two = await onlyOnce("email", mail, async () => {
    ran++;
    return "akzeptiert";
  });

  check("The first mail goes out", one.wiederholung === false && one.ergebnis === "akzeptiert");
  check("The second is recognized as repetition.", two.wiederholung === true);
  check("and the shipment ran only once", ran === 1);
  check(
    "The result of that time comes back, not an empty 'ok'",
    two.ergebnis === "akzeptiert",
  );
}

// Checks
{
  let ran = 0;
  const other = await onlyOnce("email", key("kunde@example.com", "Angebot", "Anderer Text."), async () => {
    ran++;
    return "akzeptiert";
  });
  check("Another email will come out anyway.", other.wiederholung === false && ran === 1);
}

// And the same string under another ART is something different.
{
  let ran = 0;
  const same = key("a", "b", "c");
  await onlyOnce("email", same, async () => { ran++; return "x"; });
  await onlyOnce("mcp", same, async () => { ran++; return "x"; });
  check("the same fingerprint is independently printed under another type", ran === 2);
}

// Checks
/*
 * The case is, the process falls in the middle of the shipment, the reservation has to be ready,
 * otherwise the next attempt will send a second time.
 */
globalThis.__zeilen = [];
{
  const abort = key("abbruch@example.com", "X", "Y");
  let thrown = false;
  try {
    await onlyOnce("email", abort, async () => {
      throw new Error("Netz weg, mitten im Versand");
    });
  } catch {
    thrown = true;
  }
  check("a crash in the shipment is passed", thrown);
  check("But the reservation is already", globalThis.__zeilen.length === 1);

  let again = 0;
  const afterwards = await onlyOnce("email", abort, async () => {
    again++;
    return "doch noch";
  });
  check("and the next attempt does not send a second time", again === 0);
  check("He reports it as a repetition.", afterwards.wiederholung === true);
}

// The previous behavior silently sent without a reservation on either outage.
globalThis.__zeilen = [];
globalThis.__dbKaputt = true;
{
  let ran = 0;
  await assert.rejects(onlyOnce("email",key("x","y","z"),async()=>{ ran++; return "accepted"; }));
  check("A read outage stops delivery before the external effect",ran === 0);
}
globalThis.__dbKaputt = false;

// After the window, the same mail may come out again ÷ — -
/*
 * The train is "ten minutes," and it has two halves: lock, and open again. Only the first one was
 * checked — so it didn't seem like the second one didn't exist. The unique index goes over (art,
 * fingerprint) WITHOUT time; the reading path paid attention to the window, the writing path could
 * never be inserted again afterwards. Pre-wound is by backdating the line, not by waiting: this is
 * the same state that eleven real minutes produce — and a test that lasts eleven minutes is turned
 * off.
 */
globalThis.__zeilen = [];
{
  const later = key("kunde@example.com", "Rechnung", "Anbei.");
  let ran = 0;

  const first = await onlyOnce("email", later, async () => {
    ran++;
    return "erste";
  });
  check("The first one goes out", first.wiederholung === false && ran === 1);

  // Immediately, again: must remain blocked.
  const immediately = await onlyOnce("email", later, async () => {
    ran++;
    return "zweite";
  });
  check("Immediately afterwards, it remains blocked", immediately.wiederholung === true && ran === 1);

  // Fast forward for 11 minutes.
  for (const z of globalThis.__zeilen) z.createdAt = new Date(Date.now() - 11 * 60 * 1000);

  const afterwards = await onlyOnce("email", later, async () => {
    ran++;
    return "nach elf Minuten";
  });
  check(
    "After eleven minutes, the same mail can be released again – that’s exactly what wasn’t possible before",
    afterwards.wiederholung === false && afterwards.ergebnis === "nach elf Minuten" && ran === 2,
  );
  check(
    "and there is no second line, the lock is taken over",
    globalThis.__zeilen.length === 1,
  );

  // And the accepted ban is now again from now.
  const sameAfterwards = await onlyOnce("email", later, async () => {
    ran++;
    return "drittes";
  });
  check(
    "The accepted lock immediately reappears",
    sameAfterwards.wiederholung === true && ran === 2,
  );
}

globalThis.__zeilen = [];
globalThis.__dbSchreibKaputt = true;
{
  let ran = 0;
  await assert.rejects(onlyOnce("email",key("write","x","y"),async()=>{ ran++; return "accepted"; }));
  check("A write outage stops delivery before the external effect",ran === 0);
}
globalThis.__dbSchreibKaputt = false;

if (errorValue > 0) process.exit(1);
console.log("PASS delivery reservation, duplicates, storage failure, interruption and confirmed expiry.");
