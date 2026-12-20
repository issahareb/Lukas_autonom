// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The schema step in Deploy: Set baseline, then migrate. WHY THAT SCRIPT DOES exist. Up to now, the
 * deploy ran on `db:push`: drizzle compares schema and database and aligns — with no history, no
 * backbone, no file anyone reads before. The migration switch failed in a single step: `0000`
 * contains `CREATE TABLE` without `IF NOT EXISTS` and would immediately fail on the existing
 * database, where everything already stands. The way out is not to rewrite `0000' — to keep the file
 * exactly what it does on an empty database; the way out is to mark the existing database ONCE as
 * "is already on this state"; after that, everything else goes through normally. WHY ALL ENTRY, NOT
 * ONLY `0000`. `push` aligns the database to the current schema — the state of the recent migration.
 * `generate` ran and then `prush`, has their changes already in the database. Just marking 0000
 * would reapply these migrations and run on existing columns. THREE ADDES, A DECISION: Journal has
 * already taken lines ->, just migrate. Journal empty + tables -> existing database: baseline, then
 * migrate (from the next new migration). Journal empty + empty -> fresh database: migrate normally,
 * `0000` creates everything. So the script is the same in all three cases and it can be executed
 * multiple times — important because a deploy runs twice. It writes only in
 * drizzle.__drizzle_migrations, and then calls drizzle-kit migrate. If something goes wrong, it ends
 * up with a code that is not zero — the server does not start.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import pg from "pg";

const HIER = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONEN = path.join(HIER, "migrations");

/*
 * Table names by which an existing installation is recognized. Consciously use the same prefixes as
 * tablesfilters in the drizzle configuration: on a shared database (railway postgres of a web page),
 * foreign tables are not allowed to affect the result or be touched.
 */
const EIGENE_TABELLEN = "(table_name LIKE 'lukas\\_%' OR table_name IN ('trades','bankroll_history'))";

/*
 * Exactly the hash that drizzle itself forms: sha256 about the full file content
 * (drizzle-orm/migrator.js).
 */
function journalEintraege() {
  const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONEN, "meta/_journal.json"), "utf8"));
  return journal.entries.map((e) => {
    const sql = fs.readFileSync(path.join(MIGRATIONEN, `${e.tag}.sql`), "utf8");
    return {
      tag: e.tag,
      when: e.when,
      hash: crypto.createHash("sha256").update(sql).digest("hex"),
      objekte: erzeugteObjekte(sql),
    };
  });
}

/*
 * What does this migration do — tables and added columns — check whether an existing database has
 * REALLY already passed this migration. Just counting whether any tables exist is not enough: a
 * database can be at 0000 while 0001 is still pending, and if you mark it as a baseline in a blanket
 * way, 0001 would have skipped forever — the missing tables never came.
 */
function erzeugteObjekte(sql) {
  const tabellen = [...sql.matchAll(/CREATE TABLE\s+"([^"]+)"/gi)].map((m) => m[1]);
  const spalten = [...sql.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD COLUMN\s+"([^"]+)"/gi)].map(
    (m) => ({ tabelle: m[1], spalte: m[2] }),
  );
  return { tabellen, spalten };
}

/*
 * Is this migration already done in the database? Three answers, not two: `yes', `no' — and
 * `partially'. The third case is the perilous one: the database would have a status that does not
 * describe migration.
 */
async function standVon(client, eintrag) {
  const vorhanden = [];
  const fehlend = [];

  for (const t of eintrag.objekte.tabellen) {
    const { rows } = await client.query(
      "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1",
      [t],
    );
    (rows.length ? vorhanden : fehlend).push(`Tabelle ${t}`);
  }
  for (const s of eintrag.objekte.spalten) {
    const { rows } = await client.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name=$2",
      [s.tabelle, s.spalte],
    );
    (rows.length ? vorhanden : fehlend).push(`Spalte ${s.tabelle}.${s.spalte}`);
  }

  if (vorhanden.length === 0) return { stand: "nein", fehlend };
  if (fehlend.length === 0) return { stand: "ja", fehlend };
  return { stand: "teilweise", fehlend };
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("FEHLER — DATABASE_URL fehlt.");
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // Same installation as drizzle does — same names, same columns. Both IF NOT EXISTS, so it's
    // incorrect if it's already written.
    await client.query('CREATE SCHEMA IF NOT EXISTS "drizzle"');
    await client.query(
      'CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" ' +
        "(id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)",
    );

    const { rows: journalZeilen } = await client.query(
      'SELECT count(*)::int AS anzahl FROM "drizzle"."__drizzle_migrations"',
    );
    const schonUebernommen = journalZeilen[0].anzahl > 0;

    const { rows: tabellenZeilen } = await client.query(
      `SELECT count(*)::int AS anzahl FROM information_schema.tables
         WHERE table_schema = 'public' AND ${EIGENE_TABELLEN}`,
    );
    const bestehendeInstallation = tabellenZeilen[0].anzahl > 0;

    if (schonUebernommen) {
      console.log(`Schema: Migrationen bereits uebernommen (${journalZeilen[0].anzahl} im Journal).`);
    } else if (!bestehendeInstallation) {
      console.log("Schema: frische Datenbank — die Migrationen legen alles an.");
    } else {
      /*
       * Check each migration individually, in order — and stop at the first entry, which has not yet
       * been completed. To mark them all in a lump sum was the first version and is incorrect: a
       * database can be at the level of 0000, while 0001 is pending. If we were to slip over the
       * tables, then we would never have the missing tables, and then we will check the actual
       * status, not the existence of any tables.
       */
      const eintraege = journalEintraege();
      const zuMarkieren = [];
      for (const e of eintraege) {
        const { stand, fehlend } = await standVon(client, e);
        if (stand === "ja") {
          zuMarkieren.push(e);
          continue;
        }
        if (stand === "teilweise") {
          // A stand that does not describe migration, marking would forever skip the missing,
          // passing through would fail at what already exists, both would be advised.
          console.error(
            `FEHLER — ${e.tag} ist nur teilweise vorhanden. Es fehlen: ${fehlend.join(", ")}.\n` +
              "Die Datenbank steht damit auf keinem Stand, den eine Migration beschreibt. " +
              "Das muss von Hand entschieden werden — automatisch waere es geraten.",
          );
          process.exit(1);
        }
        break; // From here everything goes normally
      }

      if (zuMarkieren.length === 0) {
        console.log(
          `Schema: bestehende Tabellen gefunden, aber keine Migration ist vollzogen — ` +
            "es wird nichts markiert, die Migrationen laufen normal.",
        );
      } else {
        // One transaction: either the whole baseline is or none. Half of it would be worse than none
        // — then one part would run again.
        await client.query("BEGIN");
        try {
          for (const e of zuMarkieren) {
            await client.query(
              'INSERT INTO "drizzle"."__drizzle_migrations" ("hash","created_at") VALUES ($1,$2)',
              [e.hash, e.when],
            );
          }
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        }
        const offen = eintraege.length - zuMarkieren.length;
        console.log(
          `Schema: bestehende Datenbank (${tabellenZeilen[0].anzahl} eigene Tabellen). ` +
            `Nachweislich vollzogen und als Basislinie markiert: ${zuMarkieren.map((e) => e.tag).join(", ")}` +
            (offen > 0 ? ` — ${offen} weitere Migration(en) laufen jetzt.` : " — nichts weiter offen."),
        );
      }
    }
  } finally {
    await client.end();
  }

  // Now, migrate. Everything runs on a fresh database, on a adopted one only what came along after
  // the baseline.
  const lauf = spawnSync("npx", ["drizzle-kit", "migrate", "--config", path.join(HIER, "drizzle.config.ts")], {
    stdio: "inherit",
    cwd: HIER,
  });
  process.exit(lauf.status ?? 1);
}

main().catch((err) => {
  console.error("FEHLER — Schema-Schritt abgebrochen:", err.message);
  process.exit(1);
});
