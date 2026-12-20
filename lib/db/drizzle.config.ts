// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "drizzle-kit";
import path from "path";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  // Keep the path relative to this package. The generator prepends "./".
  // The deploy command reads the same versioned SQL and migration journal.
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
  // Safety net for shared databases (e.g. railway postgres of a website): push ONLY grabs these
  // tables and never suggests drops for other tables.
  tablesFilter: ["lukas_*", "trades", "bankroll_history"],
});
