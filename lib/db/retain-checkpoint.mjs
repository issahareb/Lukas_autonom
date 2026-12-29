// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run from a separate operator account on a trusted host. The database is
// read-only to this job. No network destination is selected by the agent.
import { link, lstat, open, readFile, readdir, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { verifySecurityEvents } from "./verify-security-events.mjs";

const pattern = /^audit-([0-9]{19})\.json$/;
const filename = (position) => "audit-" + position.padStart(19, "0") + ".json";

export async function retainCheckpoint(client, directory, initialize = false) {
  if (!isAbsolute(directory) || !(await lstat(directory)).isDirectory())
    throw Error("Expected a dedicated absolute path");
  const files = (await readdir(directory))
    .filter((x) => x.startsWith("audit-"))
    .sort();
  if (files.some((x) => !pattern.test(x)))
    throw Error("Unexpected checkpoint name");
  if (initialize && files.length) throw Error("Already initialized");
  if (!initialize && !files.length) throw Error("Missing retained checkpoint");
  let previous;
  if (files.length) {
    const path = join(directory, files.at(-1));
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > 512)
      throw Error("Unexpected checkpoint file");
    previous = JSON.parse(await readFile(path, "utf8"));
    if (
      typeof previous?.position !== "string" ||
      filename(previous.position) !== files.at(-1)
    )
      throw Error("Checkpoint name mismatch");
  }
  const checkpoint = await verifySecurityEvents(client, previous);
  if (checkpoint.position === "0") throw Error("Nothing to anchor");
  if (previous?.position === checkpoint.position) return checkpoint;
  // Finish and flush the data before atomically publishing a new name. Link
  // refuses collisions. Two jobs cannot overwrite each other's checkpoint.
  const path = join(directory, filename(checkpoint.position));
  const tmp = join(directory, ".pending-" + randomUUID());
  const file = await open(tmp, "wx", 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(checkpoint) + "\n");
      await file.sync();
    } finally {
      await file.close();
    }
    await link(tmp, path);
  } finally {
    await unlink(tmp);
  }
  return checkpoint;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [, , directory, flag] = process.argv;
  let client;
  try {
    if (
      !process.env.DATABASE_URL ||
      !directory ||
      process.argv.length > 4 ||
      (flag !== undefined && flag !== "--init")
    )
      throw Error("Invalid configuration");
    client = new pg.Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 10000,
    });
    await client.connect();
    const checkpoint = await retainCheckpoint(
      client,
      directory,
      flag === "--init",
    );
    console.log(JSON.stringify(checkpoint));
  } catch {
    console.error(
      "Could not verify or store the audit checkpoint. Preserve earlier records and review the database and storage.",
    );
    process.exitCode = 1;
  } finally {
    await client?.end();
  }
}
