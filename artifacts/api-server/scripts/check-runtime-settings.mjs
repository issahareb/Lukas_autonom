// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check two things that you don't notice until they're missing — and then expensive. 1 SPERRE. Two
 * runs are never allowed to work on the same goals at the same time — otherwise they rewrite each
 * other's progress. The fact that this can overlap at all has three reasons, and only the first one
 * is hanging on the clock: a train can work up to 25 minutes (LUKAS_TURN_MAX_MINUTEN), measured from
 * the first model call – if the clock is tight, a slow run overtakes its own cycle. The distance is
 * currently wide (LUKAS_AUTONOMY_INTERVAL_MIN), but this is one setting, not a law, and the other
 * two reasons are unaffected anyway: during a deployment, two instances run briefly, and someone can
 * step up the instance number. The check is therefore: the second run does NOT start, the block is
 * released again afterwards, and without a database nothing happens (instead of running blind and
 * issuing tokens for a result that can not be filed anywhere). Railway sends a SIGTERM every
 * deployment. Without treatment, Node ends on the spot — in the middle of a chat response, in the
 * middle in a database write operation. The row question is checked, because everything depends on
 * it: first report health, then clocks, then no new connections, and the database last. The dummy
 * for pg_try_advisory_lock replicates what Postgres is saying: the lock belongs to a connection, and
 * it is connected.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".betrieb-check-"));
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
  `globalThis.__gesperrt = new Set();
globalThis.__sql = [];
globalThis.__verbindungen = 0;
globalThis.__pool = { beendet: 0, fehlerZuhoerer: 0 };

class Client {
  constructor(cfg) { this.cfg = cfg; this.meine = new Set(); }
  async connect() {
    if (globalThis.__dbKaputt) throw new Error("ECONNREFUSED");
    globalThis.__verbindungen++;
  }
  async query(sql, werte) {
    const schluessel = werte?.[0];
    globalThis.__sql.push(sql);
    if (sql.includes("pg_try_advisory_lock")) {
      if (globalThis.__gesperrt.has(schluessel)) return { rows: [{ ok: false }] };
      globalThis.__gesperrt.add(schluessel);
      this.meine.add(schluessel);
      return { rows: [{ ok: true }] };
    }
    if (sql.includes("pg_advisory_unlock")) {
      globalThis.__gesperrt.delete(schluessel);
      this.meine.delete(schluessel);
      return { rows: [{ ok: true }] };
    }
    return { rows: [] };
  }
  async end() {
    // Wie bei Postgres: mit der Verbindung fallen ihre Sperren.
    for (const s of this.meine) globalThis.__gesperrt.delete(s);
    this.meine.clear();
    globalThis.__verbindungen--;
  }
}
export default { Client };
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
export const pool = {
  end: async () => { globalThis.__pool.beendet++; },
  on: () => { globalThis.__pool.fehlerZuhoerer++; },
  query: async () => ({ rows: [] }),
};
`,
);

const buildValue = async (entry, file) => {
  const out = join(dir, file);
  await build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    plugins: [
      {
        name: "attrappen",
        setup(b) {
          b.onResolve({ filter: /^(pg|@workspace\/db)$/ }, () => ({ path: mock }));
          b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock }));
        },
      },
    ],
    logLevel: "silent",
  });
  return import(`file://${out}`);
};

const { mitSperre: withLock, SPERREN: LOCK } = await buildValue("src/lib/run-lock.ts", "sperre.mjs");
const { richteAbschiedEin: setFarewellOne, istImAbschied: isShuttingDown } = await buildValue("src/lib/farewell.ts", "farewell.mjs");
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

// 1. Two runs at once — only one runs through — •
{
  let ran = 0;
  let approve;
  const hangs = new Promise((r) => (approve = r));

  const first = withLock("autonomie", async () => {
    ran++;
    await hangs;
    return "fertig";
  });
  // Wait for the first one to have the lock.
  await new Promise((r) => setTimeout(r, 10));

  const second = await withLock("autonomie", async () => {
    ran++;
    return "auch fertig";
  });

  check("The second run does not start", ran === 1);
  check("The competing run returns null without throwing", second === null);

  approve();
  check("The first one runs undisturbed to the end", (await first) === "fertig");
  check("Then the lock is free again.", globalThis.__gesperrt.size === 0);
  /*
   * Expressly unlocked, not just discarded, but a direct connection would be the same — Postgres
   * releases the locks of a closed connection itself. But if there is a connection pooler in between
   * (PgBouncer in transaction mode, the rule in hosted databases), the session is NOT terminated,
   * but passed on to the next one — with the lock.
   */
  check(
    "die Sperre wird ausdrücklich freigegeben, nicht nur die Verbindung weggeworfen",
    globalThis.__sql.some((q) => q.includes("pg_advisory_unlock")),
  );
  check("and the connection is returned", globalThis.__verbindungen === 0);
}

// Different runs do NOT hinder each other • — The opposite direction: a lock that brakes everything
// would be worse than none.
{
  let approve;
  const hangs = new Promise((r) => (approve = r));
  const autonomous = withLock("autonomie", () => hangs);
  await new Promise((r) => setTimeout(r, 10));
  const moltbook = await withLock("moltbook", async () => "läuft");
  check("Moltbook is running while autonomy is working", moltbook === "läuft");
  check("The keys are different", LOCK.autonomie !== LOCK.moltbook);
  approve();
  await autonomous;
}

// A run error still releases the lock konzept struktur Strategie
{
  let thrown = null;
  try {
    await withLock("autonomie", async () => {
      throw new Error("mitten drin abgestürzt");
    });
  } catch (err) {
    thrown = err;
  }
  check("A crash in the barrel is passed", thrown?.message === "mitten drin abgestürzt");
  check("But the lock does not hang", globalThis.__gesperrt.size === 0);
  check("And neither does the connection", globalThis.__verbindungen === 0);
}

// Without a database, you go missing instead of blindly
{
  globalThis.__dbKaputt = true;
  let ran = 0;
  const result = await withLock("autonomie", async () => {
    ran++;
    return "x";
  });
  globalThis.__dbKaputt = false;
  check("Without a database, no run starts", ran === 0);
  check("and it comes back clean zero", result === null);
}

// The farewell — the order is the whole point — •
{
  const expiry = [];
  const server = {
    close(done) {
      expiry.push("keine neuen Verbindungen");
      // As if all the requests were the same.
      setTimeout(done, 5);
    },
    closeIdleConnections() {
      expiry.push("leerlaufende getrennt");
    },
    closeAllConnections() {
      expiry.push("alle getrennt");
    },
  };

  const realExit = process.exit;
  let endedWith = null;
  process.exit = (code) => {
    endedWith = code;
    expiry.push("Ende");
  };

  check("Before the signal, everything is normal", isShuttingDown() === false);

  let voiceConnectionsTo;
  const voiceEnd = new Promise((resolve) => { voiceConnectionsTo = resolve; });
  setFarewellOne(server, () => {
    expiry.push("Taktgeber aus");
    return voiceEnd;
  });
  check(
    "auf den Pool wird ein Fehler-Zuhörer gesetzt (sonst stirbt der Prozess an einer Leerlauf-Verbindung)",
    globalThis.__pool.fehlerZuhoerer === 1,
  );

  process.emit("SIGTERM");
  check("from the signal, the server reports sick", isShuttingDown() === true);
  check(
    "und zwar BEVOR irgendetwas abgebaut wird — sonst laufen noch Anfragen herein",
    expiry.indexOf("Taktgeber aus") === 0,
  );
  check(
    "die Taktgeber gehen aus, bevor keine Verbindungen mehr angenommen werden",
    expiry.indexOf("Taktgeber aus") < expiry.indexOf("keine neuen Verbindungen"),
  );

  await new Promise((r) => setTimeout(r, 15));
  check("Live connections are awaited before the pool end", globalThis.__pool.beendet === 0);
  check("No end of the process during live or closes", endedWith === null);
  voiceConnectionsTo();
  await new Promise((r) => setTimeout(r, 40));
  check("The database is closed last", globalThis.__pool.beendet === 1);
  check("and the process ends cleanly", endedWith === 0);
  check(
    "die Notbremse blieb ungenutzt — es ging ja rechtzeitig zu Ende",
    !expiry.includes("alle getrennt"),
  );

  process.exit = realExit;
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Operation: no barrel double, no lock hangs, and when shut down, the order goes up.",
);
