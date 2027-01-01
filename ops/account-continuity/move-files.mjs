// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { tree, directory } from './prepare-copy.mjs';

const guard = ok => { if (!ok) throw Error('FILE_HOLD'); };
// Leave room for PG's hex bytea representation, JSON manifests and driver buffers.
const MAX_FILE = 160 * 1024 * 1024;
const hash = data => createHash('sha256').update(data).digest('hex');

export async function volumes(input, key, visit) {
  const policies = input.volumePolicy;
  guard(Array.isArray(policies) && policies.length === input.receipt.volumes.length);
  let count = 0, bytes = 0, retained = 0;
  for (const [i, expected] of input.receipt.volumes.entries()) {
    // Every file needs an explicit disposition. Never upload an entire filesystem by default.
    const files = policies[i];
    guard(Array.isArray(files) && files.length === expected.files);
    const root = directory(join(directory(input.directory),'volume-'+i));
    const actual = await tree(key,root,null,async (path, file, stat) => {
      const policy = files.find(item => item.path === path);
      guard(policy && ['private-backup','account-file'].includes(policy.action));
      if (policy.action === 'private-backup') { retained++; return; }
      guard(stat.size <= MAX_FILE);
      count++;
      bytes += stat.size;
      if (visit) await visit({ id:count, volume:i, filename:path.split('/').pop(), path,
        size_bytes:stat.size, created_at:new Date(stat.mtimeMs).toISOString() },createReadStream(file));
    });
    guard(isDeepStrictEqual(actual,expected));
  }
  return { count, bytes, retained };
}

export async function space(source, target, input, key) {
  const external = await volumes(input,key);
  const { rows:[files] } = await source.query('SELECT coalesce(sum(size_bytes),0) AS bytes,coalesce(max(size_bytes),0) AS largest FROM public.lukas_attachments');
  const { rows:[existing] } = await target.query(`SELECT coalesce(sum(f.size_bytes::bigint+coalesce(octet_length(f.pdf_layout),0)),0) AS bytes
    FROM cloud.files f JOIN cloud.conversations c ON c.id=f.conversation_id WHERE c.account_id=$1`,[input.cloud.account]);
  const total = Number(existing.bytes)+Number(files.bytes)+external.bytes;
  guard(Number.isSafeInteger(total) && Number.isSafeInteger(input.storageBytes) && input.storageBytes>0 && input.storageBytes<=5*1024**3);
  return { external, total, allowed:input.storageBytes, fits:total<=input.storageBytes && Number(files.largest)<=MAX_FILE };
}

async function* binary(db,id,chunked) {
  await db.query('DECLARE file_parts NO SCROLL CURSOR FOR '+(chunked
    ? "SELECT decode(data,'base64') AS bytes FROM public.lukas_attachment_chunks WHERE attachment_id=$1 ORDER BY part"
    : "SELECT decode(data,'base64') AS bytes FROM public.lukas_attachments WHERE id=$1"),[id]);
  for (;;) {
    const { rows:[part] } = await db.query('FETCH NEXT FROM file_parts');
    if (!part) break;
    yield part.bytes;
  }
  await db.query('CLOSE file_parts');
}

async function store(target, account, d, stream, external) {
  const { rows:[room] } = await target.query(`SELECT r.room,m.msg FROM pg_temp.incoming r
    LEFT JOIN pg_temp.incoming m ON m.kind='messages' AND m.room=r.room AND m.old_id=$3
    WHERE r.kind=$1 AND r.old_id=$2`,[external?'volume':'conversations',String(external?0:d.conversation_id),d.message_id??null]);
  guard(room?.room && (d.message_id==null || room.msg));
  if (!room.msg) {
    const { rows:[marker] } = await target.query(`INSERT INTO cloud.messages(conversation_id,role,content,created_at,interactive)
      VALUES($1,'assistant',$2,$3,false) RETURNING id`,[room.room,external?'Datei vom persönlichen Server':'Übernommene Datei ohne Nachricht',d.created_at]);
    room.msg=marker.id;
  }
  // At most one file, never the entire collection, in process memory.
  guard(Number.isSafeInteger(d.size_bytes) && d.size_bytes>=0 && d.size_bytes<=MAX_FILE);
  const data = Buffer.alloc(d.size_bytes);
  let offset=0;
  for await (const part of stream) {
    guard(offset+part.length<=data.length);
    offset+=part.copy(data,offset);
  }
  const digest=hash(data);
  guard(offset===data.length && (!d.video_sha256 || d.video_sha256===digest));
  const mime = /^(application\/pdf|text\/plain|image\/(png|jpeg|webp|gif)|video\/(mp4|quicktime)|audio\/(mpeg|wav|mp4))$/.test(d.mime_type)
    ? d.mime_type : 'application/octet-stream';
  const { rows:[f] } = await target.query(`INSERT INTO cloud.files(conversation_id,message_id,filename,mime_type,size_bytes,data,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[room.room,room.msg,d.filename,mime,d.size_bytes,data,d.created_at]);
  const check=await target.query(`SELECT FROM cloud.files f JOIN cloud.conversations c ON c.id=f.conversation_id
    JOIN cloud.messages m ON m.conversation_id=c.id AND m.id=f.message_id
    WHERE c.account_id=$1 AND f.id=$2 AND encode(sha256(f.data),'hex')=$3 AND octet_length(f.data)=f.size_bytes`,[account,f.id,digest]);
  guard(check.rowCount===1);
  if (external) await target.query("INSERT INTO pg_temp.incoming(kind,doc,room,msg,file_id) VALUES('volume_file',$1,$2,$3,$4)",[d,room.room,room.msg,f.id]);
  else guard((await target.query("UPDATE pg_temp.incoming SET room=$2,msg=$3,file_id=$4 WHERE kind='attachments' AND old_id=$1",[String(d.id),room.room,room.msg,f.id])).rowCount===1);
}

export async function transferFiles(source,target,input,key,external) {
  const account=input.cloud.account;
  await source.query(`DECLARE source_files NO SCROLL CURSOR FOR
    SELECT to_jsonb(a)-'data' AS doc,a.data='@video-chunks:1' AS chunked FROM public.lukas_attachments a ORDER BY id`);
  for (;;) {
    const {rows:[file]}=await source.query('FETCH NEXT FROM source_files');
    if (!file) break;
    await store(target,account,file.doc,binary(source,file.doc.id,file.chunked),false);
  }
  await source.query('CLOSE source_files');
  const moved=await volumes(input,key,(d,stream)=>store(target,account,d,stream,true));
  guard(isDeepStrictEqual(external,moved));
}
