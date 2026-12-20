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
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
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

const bauen = async (eintritt, datei) => {
  const out = join(dir, datei);
  await build({
    entryPoints: [eintritt],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    plugins: [
      {
        name: "attrappen",
        setup(b) {
          b.onResolve({ filter: /^(pg|@workspace\/db)$/ }, () => ({ path: attrappe }));
          b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe }));
        },
      },
    ],
    logLevel: "silent",
  });
  return import(`file://${out}`);
};

const { mitSperre, SPERREN } = await bauen("src/lib/lauf-sperre.ts", "sperre.mjs");
const { richteAbschiedEin, istImAbschied } = await bauen("src/lib/abschied.ts", "abschied.mjs");
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

// 1. Two runs at once — only one runs through — •
{
  let gelaufen = 0;
  let freigeben;
  const haengt = new Promise((r) => (freigeben = r));

  const erster = mitSperre("autonomie", async () => {
    gelaufen++;
    await haengt;
    return "fertig";
  });
  // Wait for the first one to have the lock.
  await new Promise((r) => setTimeout(r, 10));

  const zweiter = await mitSperre("autonomie", async () => {
    gelaufen++;
    return "auch fertig";
  });

  pruefe("The second run does not start", gelaufen === 1);
  pruefe("The competing run returns null without throwing", zweiter === null);

  freigeben();
  pruefe("The first one runs undisturbed to the end", (await erster) === "fertig");
  pruefe("Then the lock is free again.", globalThis.__gesperrt.size === 0);
  /*
   * Expressly unlocked, not just discarded, but a direct connection would be the same — Postgres
   * releases the locks of a closed connection itself. But if there is a connection pooler in between
   * (PgBouncer in transaction mode, the rule in hosted databases), the session is NOT terminated,
   * but passed on to the next one — with the lock.
   */
  pruefe(
    "die Sperre wird ausdrücklich freigegeben, nicht nur die Verbindung weggeworfen",
    globalThis.__sql.some((q) => q.includes("pg_advisory_unlock")),
  );
  pruefe("and the connection is returned", globalThis.__verbindungen === 0);
}

// Different runs do NOT hinder each other • — The opposite direction: a lock that brakes everything
// would be worse than none.
{
  let freigeben;
  const haengt = new Promise((r) => (freigeben = r));
  const autonom = mitSperre("autonomie", () => haengt);
  await new Promise((r) => setTimeout(r, 10));
  const moltbook = await mitSperre("moltbook", async () => "läuft");
  pruefe("Moltbook is running while autonomy is working", moltbook === "läuft");
  pruefe("The keys are different", SPERREN.autonomie !== SPERREN.moltbook);
  freigeben();
  await autonom;
}

// A run error still releases the lock konzept struktur Strategie
{
  let geworfen = null;
  try {
    await mitSperre("autonomie", async () => {
      throw new Error("mitten drin abgestürzt");
    });
  } catch (err) {
    geworfen = err;
  }
  pruefe("A crash in the barrel is passed", geworfen?.message === "mitten drin abgestürzt");
  pruefe("But the lock does not hang", globalThis.__gesperrt.size === 0);
  pruefe("And neither does the connection", globalThis.__verbindungen === 0);
}

// Without a database, you go missing instead of blindly
{
  globalThis.__dbKaputt = true;
  let gelaufen = 0;
  const ergebnis = await mitSperre("autonomie", async () => {
    gelaufen++;
    return "x";
  });
  globalThis.__dbKaputt = false;
  pruefe("Without a database, no run starts", gelaufen === 0);
  pruefe("and it comes back clean zero", ergebnis === null);
}

// The farewell — the order is the whole point — •
{
  const ablauf = [];
  const server = {
    close(fertig) {
      ablauf.push("keine neuen Verbindungen");
      // As if all the requests were the same.
      setTimeout(fertig, 5);
    },
    closeIdleConnections() {
      ablauf.push("leerlaufende getrennt");
    },
    closeAllConnections() {
      ablauf.push("alle getrennt");
    },
  };

  const echterExit = process.exit;
  let beendetMit = null;
  process.exit = (code) => {
    beendetMit = code;
    ablauf.push("Ende");
  };

  pruefe("Before the signal, everything is normal", istImAbschied() === false);

  let sprachVerbindungenZu;
  const sprachEnde = new Promise((resolve) => { sprachVerbindungenZu = resolve; });
  richteAbschiedEin(server, () => {
    ablauf.push("Taktgeber aus");
    return sprachEnde;
  });
  pruefe(
    "auf den Pool wird ein Fehler-Zuhörer gesetzt (sonst stirbt der Prozess an einer Leerlauf-Verbindung)",
    globalThis.__pool.fehlerZuhoerer === 1,
  );

  process.emit("SIGTERM");
  pruefe("from the signal, the server reports sick", istImAbschied() === true);
  pruefe(
    "und zwar BEVOR irgendetwas abgebaut wird — sonst laufen noch Anfragen herein",
    ablauf.indexOf("Taktgeber aus") === 0,
  );
  pruefe(
    "die Taktgeber gehen aus, bevor keine Verbindungen mehr angenommen werden",
    ablauf.indexOf("Taktgeber aus") < ablauf.indexOf("keine neuen Verbindungen"),
  );

  await new Promise((r) => setTimeout(r, 15));
  pruefe("Live connections are awaited before the pool end", globalThis.__pool.beendet === 0);
  pruefe("No end of the process during live or closes", beendetMit === null);
  sprachVerbindungenZu();
  await new Promise((r) => setTimeout(r, 40));
  pruefe("The database is closed last", globalThis.__pool.beendet === 1);
  pruefe("and the process ends cleanly", beendetMit === 0);
  pruefe(
    "die Notbremse blieb ungenutzt — es ging ja rechtzeitig zu Ende",
    !ablauf.includes("alle getrennt"),
  );

  process.exit = echterExit;
}

if (fehler > 0) process.exit(1);
console.log(
  "OK — Operation: no barrel double, no lock hangs, and when shut down, the order goes up.",
);
