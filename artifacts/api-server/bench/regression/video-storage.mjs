// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Never import the application against the parent process's connection string.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createServer, request} from "node:http";
import {once} from "node:events";
import {fileURLToPath} from "node:url";
import {createHash,randomBytes} from "node:crypto";
import {openAsBlob,createReadStream} from "node:fs";
import {mkdtemp,rm,open} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withPostgres,privateUrl,runInFixture} from "./postgres.mjs";
import {isolate} from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db,url)=>{
    const report=runInFixture(url,["--import","tsx",fileURLToPath(import.meta.url),"worker"],{timeout:240000});
    const lines=report.split("\n").filter(l=>l.startsWith("PASS"));
    assert.equal(lines.length,5);
    console.log(lines.join("\n"));
  });
} else {
  const url=privateUrl(process.env.DATABASE_URL);
  isolate();
  process.env.DATABASE_URL=url.href;
  process.env.LUKAS_VIDEO_STORAGE_MIB="128";
  process.env.LUKAS_VIDEO_MAX_REQUESTS="0";
  const {default:express}=await import("express");
  const {pool}=await import("@workspace/db");
  const {default:router}=await import("../../src/routes/attachments.ts");
  const {videoBytes}=await import("../../src/lib/attachment-video.ts");
  const {writeExport}=await import("../../src/lib/backup.ts");
  const q=(sql,args)=>pool.query(sql,args);
  const server=express().use(router).listen(0,"127.0.0.1");
  await once(server,"listening");
  // Exercise multipart framing through a streaming loopback hop. Never contact an external proxy.
  let lastLength=0;
  const proxy=createServer((input,output)=>{
    lastLength=Number(input.headers["content-length"]);
    if (lastLength>129*2**20) {output.writeHead(413);output.end();input.resume();return;}
    const upstream=request({hostname:"127.0.0.1",port:server.address().port,path:input.url,
      method:input.method,headers:input.headers},reply=>{
      output.writeHead(reply.statusCode,reply.headers);reply.pipe(output);
    });
    upstream.on("error",()=>output.destroy());
    input.pipe(upstream);
  }).listen(0,"127.0.0.1");
  await once(proxy,"listening");
  const root="http://127.0.0.1:"+proxy.address().port+"/attachments/";
  const dir=await mkdtemp(join(tmpdir(),"lukas-video-test-"));
  const file=join(dir,"test.mov");
  const post=async blob=>{
    const form=new FormData();form.append("files",blob,"test.mov");
    return fetch(root+"1",{method:"POST",body:form,signal:AbortSignal.timeout(90_000)});
  };
  const sha=async input=>{
    const h=createHash("sha256");
    for await(const part of input) h.update(part);
    return h.digest("hex");
  };
  const probe=ok=>{
    const child=spawnSync(process.execPath,["lib/db/backup-probe.mjs"],{timeout:120_000,
      env:{DATABASE_URL:url.href,PATH:process.env.PATH,TMPDIR:dir},encoding:"utf8"});
    const report=JSON.parse(child.stdout.replace(/^BACKUP_PROBE /,""));
    assert.equal(child.status,ok?0:1,report.fehler);
    assert.equal(report.ok,ok);
    return report;
  };
  try {
    await q("INSERT INTO lukas_conversations(title) VALUES ('Fixture')");
    const fd=await open(file,"wx",0o600);
    const MiB=2**20;
    try {
      await fd.writeFile(Buffer.from("0000001466747970717420200000000071742020","hex"));
      const box=Buffer.alloc(8);box.writeUInt32BE(128*MiB-20);box.write("free",4);await fd.writeFile(box);
      for(let i=0;i<128;i++)await fd.writeFile(randomBytes(MiB-(i===0?28:0)));
    } finally {await fd.close()}
    // Container-shaped random bytes exercise storage only. Decode tests use real clips.
    const blob=await openAsBlob(file,{type:"video/quicktime"}), digest=await sha(createReadStream(file));
    assert.equal(blob.size,128*MiB);
    assert.equal((await post(new Blob([blob,"x"],{type:blob.type}))).status,413);
    const res=await post(blob);assert.equal(res.status,201);
    assert(lastLength>blob.size && lastLength<=129*MiB);
    const [item]=await res.json();
    const meta=async()=> (await q('SELECT video_sha256 AS "videoSha256",id,size_bytes::int AS "sizeBytes" FROM lukas_attachments WHERE id=$1',[item.id])).rows[0];
    const row=await meta();assert.equal(row.videoSha256,digest);
    assert.equal(await sha((await fetch(root+"file/"+item.id)).body),digest);
    assert.equal((await q("SELECT count(*)::int n FROM lukas_attachment_chunks WHERE chunk_sha256 IS NOT NULL")).rows[0].n,171);
    const small=blob.slice(0,200,blob.type);
    assert.equal((await post(small)).status,507);
    console.log("PASS exact 128 MiB, +1 rejection, full digest, 171 chunk hashes, quota");
    const report=probe(true);
    assert.equal(report.videos,1);assert.equal(report.videoBytes,blob.size);assert.equal(report.legacyVideos,0);
    console.log("PASS native pg_dump snapshot, independent pg_restore and video digest comparison");
    await q("UPDATE lukas_attachment_chunks SET data=overlay(data placing CASE left(data,1) WHEN 'A' THEN 'B' ELSE 'A' END from 1 for 1) WHERE part=1");
    await assert.rejects(sha(videoBytes(row,786432,786440)),/Corrupt video chunk/);
    await assert.rejects(sha(videoBytes(row)),/Corrupt video chunk/);
    assert.match(probe(false).fehler,/read source/);
    console.log("PASS equal-length corruption stopped on range, full read and backup");
    await q("DELETE FROM lukas_attachments");
    process.env.LUKAS_VIDEO_STORAGE_MIB="1";
    const half=blob.slice(0,600000,blob.type);
    const race=await Promise.all([post(half),post(half)]);
    assert.deepEqual(race.map(r=>r.status).sort(),[201,507]);
    await q("UPDATE lukas_attachments SET created_at=now()-interval '10 days'");
    assert.equal((await post(half)).status,507);
    process.env.LUKAS_VIDEO_DRAFT_DAYS="7";
    assert.equal((await post(half)).status,201);
    await q("UPDATE lukas_attachments SET created_at=now()-interval '10 days',message_id=1");
    assert.equal((await post(half)).status,507);
    console.log("PASS concurrent quota and opt-in draft expiry preserve sent videos");
    const pieces=[];let changed=false;
    await writeExport(async part=>{
      pieces.push(part);
      if(!changed && part.includes('"lukas_attachments":[')){
        changed=true;await q("DELETE FROM lukas_attachments");
      }
    });
    assert(changed);assert.equal(JSON.parse(pieces.join("")).tabellen.lukas_attachments.length,1);
    assert.equal((await q("SELECT id FROM lukas_attachments")).rowCount,0);
    await assert.rejects(writeExport(()=>{throw Error("aborted")}),/aborted/);
    assert.equal(pool.waitingCount,0);
    console.log("PASS stable export during deletion and rollback on interrupted download");
  } finally {
    proxy.close();proxy.closeAllConnections();server.close();server.closeAllConnections();await pool.end();await rm(dir,{recursive:true,force:true});
  }
}
