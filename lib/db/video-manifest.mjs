// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {createHash} from "node:crypto";

// Caller holds a read-only repeatable-read transaction. Return only aggregate
// evidence to the probe. Never log file names, row contents or individual hashes.
export async function videoManifest(client, tables) {
  const digest = () => createHash("sha256");
  const block = 768 * 1024;
  if (!Object.hasOwn(tables,"lukas_attachments")) return {videos:0,legacy:0,bytes:0};
  const chunks = Object.hasOwn(tables,"lukas_attachment_chunks");
  const {rows:fields} = await client.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND ((table_name='lukas_attachments' AND column_name='video_sha256')
      OR (table_name='lukas_attachment_chunks' AND column_name='chunk_sha256'))`);
  if (fields.length===1) throw Error("Incomplete integrity migration");
  const hashes = fields.length===2;
  const manifest=digest();
  const result={videos:0,legacy:0,bytes:0};
  let last=0,parts=0;
  while (true) {
    const {rows:[file]}=await client.query(`SELECT id,size_bytes,data,${hashes?"video_sha256":"NULL"} AS hash
      FROM public.lukas_attachments WHERE id>$1 AND mime_type LIKE 'video/%' ORDER BY id LIMIT 1`,[last]);
    if (!file) break;
    last=file.id;
    const sha=digest(),size=Number(file.size_bytes);
    const chunked=file.data==="@video-chunks:1";
    if (!Number.isSafeInteger(size) || size<=0 || size>128*1024*1024 || (chunked && !chunks))
      throw Error("Invalid video metadata");
    if (chunked) {
      for (let part=0;part*block<size;part++) {
        const {rows:[row]}=await client.query(`SELECT data,${hashes?"chunk_sha256":"NULL"} AS hash
          FROM public.lukas_attachment_chunks WHERE attachment_id=$1 AND part=$2`,[last,part]);
        if (!row) throw Error("Missing video chunk");
        const buf=Buffer.from(row.data,"base64");
        if (buf.length!==Math.min(block,size-part*block) || buf.toString("base64")!==row.data ||
            (file.hash!=null && row.hash==null) ||
            (row.hash!=null && digest().update(buf).digest("hex")!==row.hash)) throw Error("Invalid video chunk");
        sha.update(buf);parts++;
      }
    } else {
      const buf=Buffer.from(file.data,"base64");
      if (buf.length!==size || buf.toString("base64")!==file.data) throw Error("Invalid inline video");
      sha.update(buf);
    }
    const hex=sha.digest("hex");
    if (file.hash==null) result.legacy++;
    else if (file.hash!==hex) throw Error("Invalid video digest");
    manifest.update(JSON.stringify([last,size,hex,file.hash,chunked]));
    result.videos++;result.bytes+=size;
  }
  if (parts!==Number(tables.lukas_attachment_chunks??0)) throw Error("Unexpected video chunks");
  return {...result,signature:manifest.digest("hex")};
}
