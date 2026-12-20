// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * LUKAS WITHOUT OWN POSTGRES SERVER (PGlite). If you just want to try Lukas, you don't have to set
 * up a database server. PGlite is real Postgres, as a WebAssembly in the node process; the data is
 * in a folder on the disk. WHY OCKET ON A SOCKET AND NOT DIRECTLY. The server speaks to `pg` in many
 * places (pool, own connections for locks, transactions, LISTS). PGlite itself has exactly ONE
 * session. pglite-socket provides a Postgres network access with multiplexers before it: many
 * connections, and while a transaction is open, only their requests run. This leaves all database
 * code unchanged — same code, same migrations, same deploy path as with a real server. LISTEN/NOTIFY
 * between connections does not arrive; the instance bus is empty at one instance anyway, the event
 * queue returns to its 30-second call. - All connections share a session. Advisory locks are
 * therefore not mutually exclusive; lauf-blocke.ts and work-progress.ts therefore additionally hold
 * a block in the process. - An open transaction stops all other requests. For a user uncritical, for
 * many simultaneous users the wrong way: there is DATABASE_URL with real Postgres (Docker
 * installer).
 */
import { mkdir, open, readFile, rm, realpath } from "node:fs/promises";
import net from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

/**
 * pglite-socket 0.3.4 schedules a single wire message at a time. Its queue
 * keeps a connection's place while isInTransaction() is true. PostgreSQL's
 * unnamed statement and portal, however, must also stay with one client
 * between Parse/Bind and Sync *outside* a BEGIN block. Use the same queue
 * ownership for that short interval without opening a SQL transaction.
 *
 * Only the socket server sees this facade. Do not patch PGlite or change
 * the state it reports internally. Recheck this contract on library updates.
 */
function socketSession(db) {
  let extended = false;
  return {
    waitReady: db.waitReady,
    runExclusive: fn => db.runExclusive(fn),
    isInTransaction: () => extended || db.isInTransaction(),
    async execProtocolRawStream(frame, options) {
      // The socket layer has already split packets into complete messages.
      const kind = String.fromCharCode(frame[0]);
      if ("PBDEC".includes(kind)) extended = true;
      await db.execProtocolRawStream(frame, options);
      if (kind === "S") extended = false;
    },
    async exec(sql) {
      // The queue calls exec('ROLLBACK') when its owner disconnects. Send
      // rollback *before* Sync: a plain Sync could commit an unfinished write.
      // After an extended protocol error, PostgreSQL ignores the query until
      // exec's Sync. An explicit failed transaction then needs one more rollback.
      const result = await db.exec(sql);
      if (extended && sql === "ROLLBACK" && db.isInTransaction()) await db.exec(sql);
      extended = false;
      return result;
    },
  };
}

/** A free port on 127.0.0.1. */
export async function freierPort() {
  return await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/*
 * Two PGlite instances on the same folder destroy the data; PGlites themselves do not lock; the lock
 * file carries the process number; if the process is no longer alive (crash, power failure), the
 * file is orphaned and taken over.
 */
async function sperreOrdner(ordner) {
  const datei = (await realpath(ordner)) + ".sperre";
  // Serialize stale-lock recovery. Two starters must never both remove the
  // same stale PID file and accidentally delete the winner's new lock.
  const gate = datei + ".start";
  const guard = await open(gate, "wx", 0o600).catch(err => {
    if (err?.code !== "EEXIST") throw err;
    throw new Error(`Start gesperrt: ${gate}. Prüfe, ob Lukas schon startet.`);
  });
  try {
    let owner;
    try {
      owner = (await readFile(datei, "utf8")).trim();
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }
    if (owner !== undefined) {
      const pid = Number(owner);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`Ungültige Sperrdatei: ${datei}`);
      try {
        process.kill(pid, 0);
        throw new Error(`Der Datenordner ${ordner} wird schon von Prozess ${pid} benutzt. Lukas läuft dort bereits.`);
      } catch (err) {
        if (err?.code !== "ESRCH") throw err;
      }
      await rm(datei);
    }
    const h = await open(datei, "wx", 0o600);
    try { await h.writeFile(String(process.pid)); }
    finally { await h.close(); }
    return async () => { await rm(datei, { force: true }); };
  } finally {
    await guard.close();
    await rm(gate);
  }
}

/**
 * Starts PGlite with Postgres access to 127.0.0.1. `folder` = data directory; without specifying
 * only in memory (for tests).
 */
export async function startePglite({ ordner, port, maxVerbindungen = 64 } = {}) {
  let entsperren = async () => {};
  if (ordner) { await mkdir(ordner, { recursive: true }); entsperren = await sperreOrdner(ordner); }
  let db;
  try {
    db = await PGlite.create(ordner ? { dataDir: ordner, extensions: { pg_trgm } } : { extensions: { pg_trgm } });
    const p = port ?? await freierPort();
    const server = new PGLiteSocketServer({ db: socketSession(db), host: "127.0.0.1", port: p, maxConnections: maxVerbindungen });
    await server.start();
    let stopping;
    return {
      url: `postgresql://postgres@127.0.0.1:${p}/postgres?sslmode=disable`,
      stop() {
        return stopping ??= (async () => {
          await server.stop().catch(() => {});
          await db.close();
          await entsperren();
        })();
      },
    };
  } catch (err) { await db?.close(); await entsperren(); throw err; }
}

// Directly called: Start server, output URL, run until the signal.
if (import.meta.url === `file://${process.argv[1]}`) {
  const ordner = process.argv[2] || undefined;
  const { url, stop } = await startePglite({ ordner });
  console.log(url);
  const ende = async () => { await stop(); process.exit(0); };
  process.on("SIGINT", ende);
  process.on("SIGTERM", ende);
}
