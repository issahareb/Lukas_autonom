// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * LUKAS OHNE EIGENEN POSTGRES-SERVER (PGlite).
 *
 * Wer Lukas nur ausprobieren will, soll keinen Datenbankserver einrichten
 * muessen. PGlite ist echtes Postgres, als WebAssembly im Node-Prozess; die
 * Daten liegen in einem Ordner auf der Platte.
 *
 * WARUM UEBER EINEN SOCKET UND NICHT DIREKT. Der Server spricht an vielen
 * Stellen mit `pg` (Pool, eigene Verbindungen fuer Sperren, Transaktionen,
 * LISTEN). PGlite selbst hat genau EINE Sitzung. pglite-socket stellt davor
 * einen Postgres-Netzwerkzugang mit Multiplexer bereit: viele Verbindungen,
 * und waehrend eine Transaktion offen ist, laufen nur deren Anfragen. Damit
 * bleibt der gesamte Datenbankcode unveraendert — derselbe Code, dieselben
 * Migrationen, derselbe Deploy-Weg wie mit einem echten Server.
 *
 * GRENZEN (bewusst, fuer einen Einzelplatz-Lukas):
 *  - Eine Instanz. LISTEN/NOTIFY zwischen Verbindungen kommt nicht an; der
 *    Instanz-Bus ist bei einer Instanz ohnehin leer, die Ereigniswarteschlange
 *    faellt auf ihren 30-Sekunden-Abruf zurueck.
 *  - Alle Verbindungen teilen sich eine Sitzung. Advisory Locks schliessen
 *    sich darum nicht gegenseitig aus; lauf-sperre.ts und work-progress.ts
 *    halten deshalb zusaetzlich eine Sperre im Prozess.
 *  - Eine offene Transaktion haelt alle anderen Anfragen an. Fuer einen
 *    Nutzer unkritisch, fuer viele gleichzeitige Nutzer der falsche Weg:
 *    dafür gibt es DATABASE_URL mit echtem Postgres (Docker-Installer).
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

/** Ein freier Port auf 127.0.0.1. */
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
 * EIN PROZESS PRO DATENORDNER. Zwei PGlite-Instanzen auf demselben Ordner
 * zerstoeren die Daten; PGlite selbst sperrt nicht. Die Sperrdatei traegt die
 * Prozessnummer. Lebt der Prozess nicht mehr (Absturz, Stromausfall), ist die
 * Datei verwaist und wird uebernommen.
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
 * Startet PGlite mit Postgres-Zugang auf 127.0.0.1.
 * `ordner` = Datenverzeichnis; ohne Angabe nur im Speicher (fuer Tests).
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

// Direkt aufgerufen: Server starten, URL ausgeben, bis zum Signal laufen.
if (import.meta.url === `file://${process.argv[1]}`) {
  const ordner = process.argv[2] || undefined;
  const { url, stop } = await startePglite({ ordner });
  console.log(url);
  const ende = async () => { await stop(); process.exit(0); };
  process.on("SIGINT", ende);
  process.on("SIGTERM", ende);
}
