// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import type { Db } from "./db";
import { Declined } from "./chat";

type Entry = { id: string; name: string; bytes: number; archived: boolean; boundary: string };
const invalid = () => new Declined(400, "Invalid file listing");
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

// Keep the value as well as the UUID. Deleting the last file of a page must
// not invalidate the next page. Keep PostgreSQL's full timestamp precision.
export async function vaultPage(db: Db, account: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  const { query = "", sort = "recent", scope = "all", cursor, limit = 100 } = input as Record<string, unknown>;
  if (typeof query !== "string" || query.includes("\0") || Buffer.byteLength(query) > 1024 ||
      typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      (scope !== "all" && scope !== "active" && scope !== "archive")) throw invalid();

  // SQL identifiers and direction come exclusively from this closed set.
  const key = sort === "recent" ? "touched" : sort === "name" ? "lower(name)" : sort === "size" ? "bytes" : null;
  if (!key) throw invalid();
  const direction = sort === "name" ? "ASC" : "DESC";
  const type = sort === "recent" ? "timestamptz" : sort === "size" ? "bigint" : "text";
  const binding = createHash("sha256").update(JSON.stringify([account, query, sort, scope])).digest("base64url");
  const values: (string | number)[] = [account, limit + 1];
  let filter = scope === "all" ? "" : scope === "archive" ? " AND archived" : " AND NOT archived";
  if (query) filter += " AND strpos(lower(name), lower($" + values.push(query) + "::text)) > 0";
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length > 4096 || !/^[\w-]+$/.test(cursor)) throw invalid();
    let data: unknown;
    try { data = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); }
    catch { throw invalid(); }
    if (!Array.isArray(data) || data.length !== 3 || data[0] !== binding) throw invalid();
    const [, value, id] = data;
    if (typeof id !== "string" || !uuid.test(id) || typeof value !== "string" || value.includes("\0") ||
        (sort === "size" && !/^[1-9]\d{0,15}$/.test(value)) ||
        (sort === "recent" && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value) ||
          !Number.isFinite(Date.parse(value))))) throw invalid();
    filter += " AND (" + key + ",id) " + (direction === "ASC" ? ">" : "<") +
      " ($" + values.push(value) + "::" + type + ",$" + values.push(id) + "::uuid)";
  }
  const boundary = sort === "recent"
    ? `to_char(touched AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` : key + "::text";
  const { rows } = await db.query<Entry>(`
    SELECT id, name, bytes::float8 AS bytes, archived, ${boundary} AS boundary
    FROM vault_files WHERE account_id=$1 AND ready${filter}
    ORDER BY ${key === "bytes" ? "vault_files.bytes" : key} ${direction}, id ${direction} LIMIT $2`, values);
  const last = rows[limit - 1];
  const next = rows.length > limit && last
    ? Buffer.from(JSON.stringify([binding, last.boundary, last.id])).toString("base64url") : null;
  const files = rows.slice(0, limit).map(({ id, name, bytes, archived }) => ({ id, name, bytes, archived }));
  return { files, next };
}
