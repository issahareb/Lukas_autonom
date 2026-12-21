// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The embedded database serves one private local installation. A socket
// multiplexer lets pg clients use a single PostgreSQL session. Session
// locks and LISTEN/NOTIFY cannot provide cross-client coordination here.
// Keep the application locks and polling fallback. Use PostgreSQL for
// multiple workers or installations with concurrent writers.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lstat, mkdir, open, readFile, rm, realpath } from "node:fs/promises";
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
export async function availablePort() {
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

// Two writers sharing a PGlite directory can corrupt the data. Keep
// the legacy lock path so mixed-version launches still exclude each other.
async function lockDirectory(directory) {
  const file = (await realpath(directory)) + ".sperre";
  // Serialize stale-lock recovery. Two starters must never both remove the
  // same stale PID file and accidentally delete the winner's new lock.
  const gate = file + ".start";
  const guard = await open(gate, "wx", 0o600).catch(err => {
    if (err?.code !== "EEXIST") throw err;
    throw new Error(`Startup lock ${gate} exists. Check whether Lukas is already starting.`);
  });
  try {
    let owner;
    try {
      owner = (await readFile(file, "utf8")).trim();
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }
    if (owner !== undefined) {
      const pid = Number(owner);
      if (!/^[1-9]\d*$/.test(owner) || !Number.isSafeInteger(pid)) throw new Error(`Invalid database lock file at ${file}.`);
      try {
        process.kill(pid, 0);
        throw new Error(`Database directory ${directory} is already in use by process ${pid}.`);
      } catch (err) {
        if (err?.code !== "ESRCH") throw err;
      }
      await rm(file);
    }
    const h = await open(file, "wx", 0o600);
    let identity;
    try {
      await h.writeFile(String(process.pid));
      identity = await h.stat({ bigint: true });
    } finally { await h.close(); }
    return async () => {
      // A replacement may carry the same PID. It still belongs to the new owner.
      const current = await lstat(file, { bigint: true }).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (current?.dev !== identity.dev || current.ino !== identity.ino) return;
      if (await readFile(file, "utf8") === String(process.pid)) await rm(file, { force: true });
    };
  } finally {
    await guard.close();
    await rm(gate);
  }
}

// Retain the old option names for existing callers and on-disk directories.
// Conflicts must never open the wrong database or fall back to memory.
export async function startPglite({
  directory, ordner, port = 0, maxConnections, maxVerbindungen,
} = {}) {
  if (directory != null && ordner != null && resolve(directory) !== resolve(ordner)) {
    throw new Error("Conflicting database directories.");
  }
  if (maxConnections != null && maxVerbindungen != null && maxConnections !== maxVerbindungen) {
    throw new Error("Conflicting connection limits.");
  }
  directory ??= ordner;
  maxConnections ??= maxVerbindungen ?? 64;
  if (directory !== undefined && (typeof directory !== "string" || !directory.trim())) {
    throw new Error("Provide a non-empty local database directory.");
  }
  if (!Number.isSafeInteger(maxConnections) || maxConnections < 1) {
    throw new Error("The connection limit must be a positive integer.");
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid database port.");

  let unlock = async () => {};
  if (directory) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    unlock = await lockDirectory(directory);
  }
  let db, server, stopping;
  function stop() {
    return stopping ??= (async () => {
      await server?.stop().catch(() => {});
      await db?.close();
      await unlock();
    })();
  }
  try {
    db = await PGlite.create({ ...(directory && { dataDir: directory }), extensions: { pg_trgm } });
    // Port zero binds the listener in one step. A test bind followed by
    // close and re-open would race another process on a shared machine.
    server = new PGLiteSocketServer({ db: socketSession(db), host: "127.0.0.1", port, maxConnections });
    await server.start();
    const address = server.getServerConn();
    if (!/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(address)) throw new Error("Invalid local socket address.");
    return { url: `postgresql://postgres@${address}/postgres?sslmode=disable`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

// Existing scripts may keep importing the original public names.
export { startPglite as startePglite, availablePort as freierPort };

// Print only the loopback URL on stdout for callers reading the first line.
if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  const { url, stop } = await startPglite({ directory: process.argv[2] });
  const end = async () => { await stop(); process.exitCode = 0; };
  process.on("SIGINT", end);
  process.on("SIGTERM", end);
  console.log(url);
}
