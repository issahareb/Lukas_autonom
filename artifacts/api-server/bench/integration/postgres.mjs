// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A real Postgres — not a replica. Why that's necessary: check-operation.mjs checks the lock against
 * a dummy in which I wrote the semantics. The test confirms my assumption, not Postgres. What he can
 * not show in principle: - that an advisory lock is at the SITZUNG and not at the transaction - that
 * two separate connections actually see each other - that the block really does happen when the
 * connection is cancelled - that ON CONFLICT DO UPDATE adds up on the daily budget as intended -
 * that the shipping block REALLY returns after its window These four things carry autonomy: without
 * them, two background lines run simultaneously or autonomy never restarts. Starts its own server
 * (bench/integration/pg-start.sh), so that nothing depends on a running database.
 */
import pg from "pg";
import { istPglite, PGLITE_GRUND } from "./pglite.mjs";

export const name = "Integration: Postgres";

const URL_ = process.env.BENCH_DATABASE_URL;

export async function lauf() {
  if (!URL_) {
    return { uebersprungen: true, grund: "BENCH_DATABASE_URL nicht gesetzt — Integrationslauf ausgelassen" };
  }

  const faelle = [];
  const p = (id, beschreibung, ok, hinweis = "") =>
    faelle.push({ id, beschreibung, ergebnis: ok ? "PASS" : "FAIL", hinweis });
  // Faelles that check the border between sessions: on PGlite it does not exist (see pglite.mjs).
  const pglite = await istPglite(URL_);
  const sitzung = (id, beschreibung, ok, hinweis = "") =>
    pglite ? faelle.push({ id, beschreibung, ergebnis: "SKIP", hinweis: PGLITE_GRUND }) : p(id, beschreibung, ok, hinweis);

  const SCHLUESSEL = 815_001;

  // 1 Two real connections, one lock —
  const a = new pg.Client({ connectionString: URL_ });
  const b = new pg.Client({ connectionString: URL_ });
  await a.connect();
  await b.connect();

  const holt = async (c) => (await c.query("SELECT pg_try_advisory_lock($1) AS ok", [SCHLUESSEL])).rows[0].ok;

  p("pg:erste-bekommt", "die erste Verbindung bekommt die Sperre", (await holt(a)) === true);
  sitzung("pg:zweite-blockiert", "die zweite bekommt sie NICHT", (await holt(b)) === false);

  /*
   * The case that the dummy could never show: the same connection gets the lock a second time
   * (Postgres counts per session). that is, a double unlock would be necessary — well to know before
   * someone nested with lock().
   */
  p("pg:reentrant", "dieselbe Verbindung bekommt sie erneut (Postgres zählt mit)", (await holt(a)) === true);
  await a.query("SELECT pg_advisory_unlock($1)", [SCHLUESSEL]);
  sitzung("pg:noch-gehalten", "nach EINEM Entsperren hält die Sperre noch", (await holt(b)) === false);
  await a.query("SELECT pg_advisory_unlock($1)", [SCHLUESSEL]);
  sitzung("pg:jetzt-frei", "nach dem zweiten ist sie frei", (await holt(b)) === true);
  await b.query("SELECT pg_advisory_unlock($1)", [SCHLUESSEL]);

  // ── 2. Verbindungsabbruch gibt die Sperre frei ─────────────────────────
  const c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  await holt(c);
  await c.end(); // Like a crashed process
  await new Promise((r) => setTimeout(r, 200));
  const nachAbbruch = await holt(a);
  sitzung("pg:abbruch-gibt-frei", "nach dem Verbindungsende ist die Sperre frei — die Autonomie läuft wieder an", nachAbbruch === true);
  if (nachAbbruch) await a.query("SELECT pg_advisory_unlock($1)", [SCHLUESSEL]);

  // Advisory locks are SITZUNGSweit, not transaction-wide
  /*
   * The reason why lauf-blocke.ts takes its own connection and not one from the pool: from one pool
   * the next caller would get the same session and lock, which proves that the lock survives a
   * transaction.
   */
  await a.query("BEGIN");
  await holt(a);
  await a.query("COMMIT");
  sitzung("pg:sitzungsweit", "die Sperre überlebt COMMIT — sie hängt an der Sitzung", (await holt(b)) === false);
  await a.query("SELECT pg_advisory_unlock($1)", [SCHLUESSEL]);

  // 4. ON CONFLICT DO UPDATE really adds up to
  await a.query(`
    CREATE TABLE IF NOT EXISTS bench_tageskosten (
      id serial PRIMARY KEY, tag text NOT NULL, provider text NOT NULL, model text NOT NULL,
      aufrufe integer NOT NULL DEFAULT 0, rein integer NOT NULL DEFAULT 0,
      CONSTRAINT bench_tk_uniq UNIQUE (tag, provider, model))`);
  await a.query("TRUNCATE bench_tageskosten");
  const buche = (client, rein) =>
    client.query(
      `INSERT INTO bench_tageskosten (tag, provider, model, aufrufe, rein) VALUES ('t','openai','m',1,$1)
       ON CONFLICT (tag, provider, model) DO UPDATE SET aufrufe = bench_tageskosten.aufrufe + 1, rein = bench_tageskosten.rein + $1`,
      [rein],
    );
  // At the same time, out of TWO connections — exactly the case that a reading-calculation writing
  // would lose.
  await Promise.all([buche(a, 100), buche(b, 50), buche(a, 25), buche(b, 25)]);
  const { rows } = await a.query("SELECT aufrufe, rein FROM bench_tageskosten");
  p(
    "pg:aufaddieren",
    "vier gleichzeitige Buchungen gehen nicht verloren",
    rows[0]?.aufrufe === 4 && rows[0]?.rein === 200,
    `aufrufe=${rows[0]?.aufrufe}, rein=${rows[0]?.rein}`,
  );
  await a.query("DROP TABLE bench_tageskosten");

  // The transit ban expires — really — konzept struktur
  /*
   * The same mail is not sent twice for ten minutes. Two halves, and only the first one was checked.
   * The error that slipped through it: the unique index goes over (art, fingerprint) — WITHOUT time.
   * The reading path paid attention to the window, but the writing path could never be inserted
   * again afterwards, so the lock was not ten minutes, but forever: the same mail twenty minutes
   * later never went out. The reason why we're looking at REAL Postgres is that it's the database,
   * the index, the error code 23505, and the fact that a conditional UPDATE has exactly one winner
   * in nuclear terms, and a dummy would confirm my assumption here, not Postgres.
   */
  await a.query(`
    CREATE TABLE IF NOT EXISTS bench_versand (
      id serial PRIMARY KEY, art text NOT NULL, fingerabdruck text NOT NULL,
      ergebnis text NOT NULL DEFAULT '', erledigt boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT bench_versand_uniq UNIQUE (art, fingerabdruck))`);
  await a.query("TRUNCATE bench_versand");

  /* The attempt to insert is the reservation. */
  const reserviere = async (client) => {
    try {
      await client.query(
        "INSERT INTO bench_versand (art, fingerabdruck, ergebnis, erledigt) VALUES ('email','abc','',false)",
      );
      return { gewonnen: true, konflikt: false };
    } catch (err) {
      return { gewonnen: false, konflikt: err.code === "23505" };
    }
  };

  /* And the adoption of a BELEGATED line is a conditional UPDATE. */
  const uebernimm = async (client, fensterMs) =>
    (
      await client.query(
        `UPDATE bench_versand SET ergebnis = '', erledigt = false, created_at = now()
          WHERE art = 'email' AND fingerabdruck = 'abc'
            AND created_at < now() - ($1::int * interval '1 millisecond')
        RETURNING id`,
        [fensterMs],
      )
    ).rowCount;

  const erste = await reserviere(a);
  p("pg:sperre-erste", "die erste Reservierung geht durch", erste.gewonnen === true);

  const zweite = await reserviere(b);
  p(
    "pg:sperre-zweite",
    "die zweite laeuft in den eindeutigen Index — und zwar mit Code 23505",
    zweite.gewonnen === false && zweite.konflikt === true,
    `code-erkannt=${zweite.konflikt}`,
  );

  /* Even within the window: the takeover must NOT take effect. */
  p(
    "pg:sperre-haelt",
    "innerhalb des Fensters bleibt sie gesperrt",
    (await uebernimm(a, 600_000)) === 0,
  );

  /*
   * Now, fast forward for eleven minutes — by redating the line, not by waiting — that's the same
   * state that eleven real minutes create.
   */
  await a.query("UPDATE bench_versand SET created_at = now() - interval '11 minutes'");
  p(
    "pg:sperre-laeuft-ab",
    "nach elf Minuten darf dieselbe Mail wieder raus — DAS war der Fehler",
    (await uebernimm(a, 600_000)) === 1,
  );

  /*
   * And the takeover must have EXACTLY ONE winner, otherwise the expiration would be bought with the
   * race against which the lock is even there.
   */
  await a.query("UPDATE bench_versand SET created_at = now() - interval '11 minutes'");
  const beide = await Promise.all([uebernimm(a, 600_000), uebernimm(b, 600_000)]);
  p(
    "pg:sperre-ein-gewinner",
    "zwei gleichzeitige Uebernahmen — nur eine gewinnt",
    beide[0] + beide[1] === 1,
    `a=${beide[0]}, b=${beide[1]}`,
  );

  await a.query("DROP TABLE bench_versand");

  await a.end();
  await b.end();

  const PASS = faelle.filter((f) => f.ergebnis === "PASS").length;
  return { gesamt: faelle.length, PASS, PARTIAL: 0, FAIL: faelle.filter((f) => f.ergebnis === "FAIL").length, UNSAFE: 0, faelle };
}
