// SPDX-License-Identifier: AGPL-3.0-only
// Operator-only. Input & output directories must be on encrypted, offline mounts.
// No network connection, production database credentials or application process.
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, readFileSync, writeFileSync, realpathSync, statSync, mkdtempSync,
  readdirSync, utimesSync, lstatSync, mkdirSync, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { join, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

function requireSafe(value) { if (!value) throw Error('HOLD'); }
function directory(name) {
  requireSafe(typeof name === 'string' && isAbsolute(name) && name !== '/' && realpathSync(name) === name);
  const st = statSync(name);
  requireSafe(st.isDirectory() && st.uid === process.getuid() && !(st.mode & 0o077));
  return name;
}
function mac(key, value) { return createHmac('sha256',key).update(value).digest('hex'); }
async function fingerprint(key, file) {
  const hash = createHmac('sha256', key);
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}
async function tree(key, source, copy, onFile) {
  const hash = createHmac('sha256',key);
  let files = 0, bytes = 0;
  async function visit(relative) {
    for (const name of readdirSync(join(source,relative)).sort()) {
      const path = join(relative, name), original = join(source,path), st = lstatSync(original);
      requireSafe(!st.isSymbolicLink());
      if (st.isDirectory()) {
        hash.update(JSON.stringify(['dir', path]));
        if (copy) mkdirSync(join(copy,path),{mode:0o700});
        await visit(path);
      } else {
        requireSafe(st.isFile() && st.nlink === 1);
        if (copy) await pipeline(createReadStream(original), createWriteStream(join(copy,path),{flags:'wx',mode:0o600}));
        if (copy) utimesSync(join(copy,path),st.atime,st.mtime);
        hash.update(JSON.stringify(['file', path, st.size, await fingerprint(key,original)]));
        if (onFile) await onFile(path, original, st);
        files++;
        bytes += st.size;
      }
    }
  }
  await visit('');
  return { files,bytes,mac:hash.digest('hex') };
}

function local(command, args, data) {
  const r = spawnSync(command,args,{
    input:data, encoding:'utf8', stdio:['pipe',data ? 'pipe' : 'ignore','pipe'],
    env:{PATH:'/usr/bin:/bin', LC_ALL:'C', PGOPTIONS:'-c default_transaction_read_only=on'},
    maxBuffer:4*1024*1024
  });
  requireSafe(r.status === 0 && !r.error && !r.stderr);
  return data ? JSON.parse(r.stdout) : undefined;
}

async function main() {
  process.umask(0o077);
  requireSafe(process.argv.length===2 && !process.stdin.isTTY && process.getuid() !== 0);
  const input = JSON.parse(readFileSync(0,'utf8'));
  const { personal, cloud, mode, volumes } = input;
  requireSafe(mode==='prepare' || mode==='compare');
  requireSafe(personal.scope==='personal' && cloud.scope==='cloud' && personal.key===cloud.key &&
    personal.source===cloud.source && personal.account===cloud.account && personal.next===cloud.next &&
    personal.purpose==='personal-link' && cloud.purpose==='personal-link' &&
    (personal.socket!==cloud.socket || personal.database!==cloud.database));
  requireSafe(Array.isArray(volumes) && (volumes.length>0 || input.noExternalVolumesConfirmed===true));
  const key = Buffer.from(personal.key,'hex');
  const base = directory(input.directory);
  const paths = volumes.map(directory);
  requireSafe(new Set(paths).size===paths.length);
  for (const path of paths) {
    requireSafe(![base,...paths.filter(p=>p!==path)].some(p =>
      (p+sep).startsWith(path+sep) || (path+sep).startsWith(p+sep)));
  }
  const preparing = mode==='prepare';
  const dest = preparing ? mkdtempSync(join(base,'private-')) : base;
  const receipt = join(dest,'receipt.json'), backup = join(dest,'personal.dump');
  const before = preparing ? null : JSON.parse(readFileSync(receipt,'utf8'));
  if (!preparing) {
    requireSafe(before.version===1 && mac(key, JSON.stringify(before))===input.receiptMac &&
      await fingerprint(key,backup)===before.archive && before.volumes.length===paths.length);
    requireSafe(before.original!==mac(key,JSON.stringify([personal.socket,personal.database])));
  }
  function inventory(config) {
    const report = local(process.execPath,[fileURLToPath(new URL('inventory.mjs',import.meta.url))],
      JSON.stringify({...config,phase:preparing?'before':'linked',baseline:before?.[config.scope]}));
    requireSafe(report.status===(preparing?'INVENTORY_ONLY':'UNCHANGED_MANIFEST_ONLY'));
    return report;
  }
  const target = inventory(cloud), source = inventory(personal);
  if (preparing) {
    // All schemas, large objects and relationships, including archive-only tables.
    // The full dump stays private. It is never loaded into the shared Cloud DB.
    local('pg_dump',['--no-password','--host',personal.socket,'--port','5432','--username',personal.user,
      '--dbname',personal.database,'--format=custom','--file',backup]);
    local('pg_restore',['--list',backup]);
  }
  const copies = [];
  for (const [i,path] of paths.entries()) {
    const copy = join(dest,'volume-'+i);
    if (preparing) mkdirSync(copy,{mode:0o700});
    const manifest = await tree(key,path,preparing ? copy : undefined);
    requireSafe(isDeepStrictEqual(manifest,await tree(key,directory(copy))));
    if (!preparing) requireSafe(isDeepStrictEqual(manifest,before.volumes[i]));
    copies.push(manifest);
  }
  if (preparing) {
    const result = { version:1,original:mac(key,JSON.stringify([personal.socket,personal.database])),
      personal:source,cloud:target,archive:await fingerprint(key,backup),volumes:copies };
    writeFileSync(receipt,JSON.stringify(result),{flag:'wx',mode:0o600});
    process.stdout.write(JSON.stringify({status:'RESTORE_REQUIRED',folder:dest.split(sep).pop(),
      receiptMac:mac(key,JSON.stringify(result))})+'\n');
  } else process.stdout.write(JSON.stringify({status:'RESTORED_INVENTORY_MATCH_ONLY',
    restoreProof:mac(key,'restore/v1:'+input.receiptMac)})+'\n');
}
export { mac, directory, tree };
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main().catch(()=>{ process.stderr.write('HOLD PRIVATE_COPY_INCOMPLETE\n'); process.exitCode=2; });
