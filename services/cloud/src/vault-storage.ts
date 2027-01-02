// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AwsClient } from "aws4fetch";
import { createHash } from "node:crypto";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import type { Db } from "./db";

const MiB = 1024 ** 2;
export const PART = 4 * MiB;
// maxFile is still the client capability flag. Personal files share one byte budget.
const storage = (total: number) => ({ total, maxFile: total });
export const allowances = {
  free: storage(500 * MiB),
  pro: storage(25 * 1024 * MiB),
  max: storage(100 * 1024 * MiB),
};
export const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const compress = promisify(gzip), decompress = promisify(gunzip);
export async function pack(data: Buffer) {
  const packed = await compress(data, { level: 4 });
  return packed.byteLength < data.byteLength ? { bytes: packed, compressed: true } : { bytes: data, compressed: false };
}
export async function unpack(data: Buffer, compressed: boolean, hash: string) {
  const raw = compressed ? await decompress(data, { maxOutputLength: PART }) : data;
  if (digest(raw) !== hash) throw Error("Object integrity mismatch");
  return raw;
}

// Private bucket URL including the bucket, no signed URLs or credentials on the device.
export function objectStore(env = process.env) {
  const { LUKAS_FILES_URL: base, LUKAS_FILES_KEY: accessKeyId, LUKAS_FILES_SECRET: secretAccessKey,
    LUKAS_FILES_REGION: region } = env;
  if (env.LUKAS_FILES_PROFILE && env.LUKAS_FILES_PROFILE!=="ovh-eu") throw Error("Invalid vault profile");
  const ovh=env.LUKAS_FILES_PROFILE==="ovh-eu";
  if (ovh && (!accessKeyId || !secretAccessKey || !base || !region ||
      !["eu-west-par","eu-south-mil"].includes(region) ||
      !new RegExp("^https://s3[.]"+region+"[.]io[.]cloud[.]ovh[.]net/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]/?$").test(base) ||
      env.LUKAS_FILES_TIERING==="on" || !["railway","pair"].includes(env.LUKAS_FILES_TRANSFER??"railway") ||
      !["railway","worker"].includes(env.LUKAS_FILES_BACKUP_ROUTE??"railway")))
    throw Error("Incomplete OVH 3-AZ vault configuration");
  if (!base || !accessKeyId || !secretAccessKey || !region) return;
  let url: URL;
  try { url = new URL(base); } catch { throw Error("Invalid private object endpoint"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw Error("Invalid private object endpoint");
  const client = new AwsClient({ service: "s3", region, accessKeyId, secretAccessKey, retries: 0 });
  async function send(method: string, key: string, body?: Buffer, archive=false) {
    const headers: Record<string,string> = {};
    if (ovh && (body || archive)) {
      headers["x-amz-server-side-encryption"]="AES256";
      if (archive) {
        headers["x-amz-storage-class"]="GLACIER_IR";
        headers["x-amz-copy-source"]=url.pathname.replace(/\/$/,"")+"/vault/v1/"+key;
        headers["x-amz-metadata-directive"]="REPLACE";
      }
    }
    if (body && env.LUKAS_FILES_TIERING === "on") headers["x-amz-storage-class"] = "INTELLIGENT_TIERING";
    const response = await client.fetch(base!.replace(/\/+$/, "") + "/vault/v1/" + key, {
      method, headers, body: body && new Uint8Array(body), redirect: "error", signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok && !(method === "DELETE" && response.status === 404)) {
      await response.body?.cancel();
      throw Error("Private object storage unavailable");
    }
    return response;
  }
  return {
    async archive(key:string, size:number) {
      if (!ovh) throw Error("Active Archive requires OVH 3-AZ");
      const current=await send("HEAD",key);
      if (current.headers.get("x-amz-storage-class")!=="GLACIER_IR") {
        const response=await send("PUT",key,undefined,true);
        const xml=await response.text();
        if (!xml.includes("CopyObjectResult") || xml.includes("<Error")) throw Error("Archive copy failed");
      }
      const head=await send("HEAD",key);
      if (head.headers.get("x-amz-storage-class")!=="GLACIER_IR" ||
          Number(head.headers.get("content-length"))!==size) throw Error("Unconfirmed archive class");
    },
    async put(key: string, bytes: Buffer) { await (await send("PUT", key, bytes)).body?.cancel(); },
    async remove(key: string) { await (await send("DELETE", key)).body?.cancel(); },
    async get(key: string) {
      const reader = (await send("GET", key)).body!.getReader(), parts: Buffer[] = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if ((size += value.length) > PART) throw Error("Oversized object");
          parts.push(Buffer.from(value));
        }
      } finally { await reader.cancel(); }
      return Buffer.concat(parts);
    },
  };
}

export const vaultSchema = `
CREATE TABLE IF NOT EXISTS vault_files (
  id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name text NOT NULL, bytes bigint NOT NULL CHECK (bytes > 0), ready boolean NOT NULL DEFAULT false,
  touched timestamptz NOT NULL DEFAULT now(), archived boolean NOT NULL DEFAULT false,
  UNIQUE (account_id,id));
CREATE INDEX IF NOT EXISTS vault_owner ON vault_files(account_id,touched);
CREATE INDEX IF NOT EXISTS vault_pending ON vault_files(account_id) WHERE NOT ready;
CREATE INDEX IF NOT EXISTS vault_recent ON vault_files(account_id,touched,id) WHERE ready;
CREATE INDEX IF NOT EXISTS vault_by_name ON vault_files(account_id,lower(name),id) WHERE ready;
CREATE INDEX IF NOT EXISTS vault_by_size ON vault_files(account_id,bytes,id) WHERE ready;
CREATE TABLE IF NOT EXISTS vault_parts (
  account_id uuid NOT NULL, file_id uuid NOT NULL, slot integer NOT NULL,
  object_id uuid NOT NULL, hash text NOT NULL, compressed boolean NOT NULL,
  PRIMARY KEY(file_id,slot), FOREIGN KEY(account_id,file_id) REFERENCES vault_files(account_id,id) ON UPDATE CASCADE ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS vault_matching ON vault_parts(account_id,hash);
CREATE INDEX IF NOT EXISTS vault_objects ON vault_parts(object_id);
CREATE TABLE IF NOT EXISTS vault_garbage (object_id uuid PRIMARY KEY, due timestamptz NOT NULL);
CREATE OR REPLACE FUNCTION release_part() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO cloud.vault_garbage VALUES(OLD.object_id,now()+interval '5 minutes') ON CONFLICT DO NOTHING;
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER release_part AFTER DELETE ON vault_parts FOR EACH ROW EXECUTE FUNCTION release_part();
`;

// A failed upload has a cleanup record before the first external write. A shared
// chunk stays alive until its last reference (including unfinished uploads) goes away.
export async function maintainVault(db: Db, store: Pick<NonNullable<ReturnType<typeof objectStore>>,"remove"> | undefined = objectStore()) {
  if (!store) return;
  await db.query("DELETE FROM vault_files WHERE NOT ready AND touched < now()-interval '24 hours'");
  await db.query("UPDATE vault_files SET archived=true WHERE ready AND NOT archived AND touched<now()-interval '90 days'");
  const { rows } = await db.query(`WITH due AS (SELECT object_id FROM vault_garbage WHERE due<=now()
    ORDER BY due LIMIT 128 FOR UPDATE SKIP LOCKED)
    UPDATE vault_garbage g SET due=now()+interval '15 minutes' FROM due
    WHERE g.object_id=due.object_id RETURNING g.object_id`);
  for (const { object_id } of rows) {
    // Lock a surviving reference through deletion of the queue entry. Its
    // eventual deletion will enqueue the object again.
    if ((await db.query(`DELETE FROM vault_garbage WHERE object_id=$1 AND EXISTS
        (SELECT 1 FROM vault_parts WHERE object_id=$1 LIMIT 1 FOR SHARE)`,[object_id])).rowCount) continue;
    await store.remove(object_id);
    if (process.env.LUKAS_FILES_PROFILE==="ovh-eu") await db.query("DELETE FROM vault_inventory WHERE object_id=$1",[object_id]);
    await db.query("DELETE FROM vault_garbage WHERE object_id=$1",[object_id]);
  }
}
