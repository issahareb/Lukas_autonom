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
import { mkdir, open, readFile, rm } from "node:fs/promises";
import net from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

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
  const datei = ordner.replace(/[\\/]+$/, "") + ".sperre";
  for (let versuch = 0; versuch < 2; versuch++) {
    try {
      const h = await open(datei, "wx");
      await h.writeFile(String(process.pid));
      await h.close();
      return async () => { await rm(datei, { force: true }); };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      const pid = Number((await readFile(datei, "utf8").catch(() => "")).trim());
      let lebt = false;
      if (pid > 0 && pid !== process.pid) { try { process.kill(pid, 0); lebt = true; } catch (e) { lebt = e?.code === "EPERM"; } }
      if (lebt) throw new Error(`Der Datenordner ${ordner} wird schon von Prozess ${pid} benutzt. Lukas läuft dort bereits.`);
      await rm(datei, { force: true });
    }
  }
  throw new Error(`Sperrdatei für ${ordner} nicht anlegbar`);
}

/**
 * Startet PGlite mit Postgres-Zugang auf 127.0.0.1.
 * `ordner` = Datenverzeichnis; ohne Angabe nur im Speicher (fuer Tests).
 */
export async function startePglite({ ordner, port, maxVerbindungen = 64 } = {}) {
  let entsperren = async () => {};
  if (ordner) { await mkdir(ordner, { recursive: true }); entsperren = await sperreOrdner(ordner); }
  try {
    const db = await PGlite.create(ordner ? { dataDir: ordner, extensions: { pg_trgm } } : { extensions: { pg_trgm } });
    const p = port ?? await freierPort();
    const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: p, maxConnections: maxVerbindungen });
    await server.start();
    return {
      url: `postgresql://postgres@127.0.0.1:${p}/postgres?sslmode=disable`,
      async stop() {
        await server.stop().catch(() => {});
        await db.close().catch(() => {});
        await entsperren();
      },
    };
  } catch (err) { await entsperren(); throw err; }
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
