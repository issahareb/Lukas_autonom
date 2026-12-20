// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "drizzle-kit";
import path from "path";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  /*
   * Versioned migrations next to `push`. `punch` adjusts the schema and is convenient when
   * developing — but there is no history, no backlog, and no file that anyone reads beforehand. An
   * accidentally destructive change only occurs in operation. `drizzle-kit generate` writes SQL
   * files with a consecutive number and a journal here. `migrate` records them in order and
   * remembers what was already running in __drizzl_migrations.
   */
  /*
   * RELATIVE, not absolute — and that's not a beauty error. Here it said path.join(__dirname,
   * "./migrations"). `migrate` coped with this, `generate` did not: it precedes the value with a
   * "./" and then searches under `.//home/user/.../meta/0000_snapshot.json` — a relative path that
   * never exists. `generat` broke off every time. The result was not just an error message: it is
   * the reason why the migration chain lacked three tables and two columns. If you can't generate
   * anything, you just push the schema change — and because push worked, it wasn't noticeable until
   * the deploy was switched. Stay relative; the npm scripts run with this folder as a working
   * directory anyway.
   */
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
  // Safety net for shared databases (e.g. railway postgres of a website): push ONLY grabs these
  // tables and never suggests drops for other tables.
  tablesFilter: ["lukas_*", "trades", "bankroll_history"],
});
