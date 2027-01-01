// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0

import { createHmac, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { readFile, rename, unlink, writeFile, lstat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

type Span = [number,number];
type Index = { spans:Span[]; counts:number[] };
const edge = (text:string,i:number) => i>0 && /[\uDC00-\uDFFF]/.test(text.charAt(i)) ? i-1 : i;

// Literal UTF-16 offsets match the existing result reader. Round-robin across
// terms so a common heading cannot crowd out a rarer identifier.
export function locate(text:string, terms:string[], from:number, width:number):Index {
  const hits:number[][]=[];
  const counts:number[]=[];
  for (const term of terms) {
    const positions:number[]=[];
    let count=0;
    for(let i=text.indexOf(term,from);i>=0 && term.length;i=text.indexOf(term,i+term.length)){
      if (count++<12) positions.push(i);
    }
    hits.push(positions);
    counts.push(count);
  }
  const spans:Span[]=[];
  for(let round=0;round<12 && spans.length<8;round++) for(const row of hits){
    const at=row[round];
    if(at===undefined || spans.length>=8) continue;
    const start=edge(text,Math.max(from,at-Math.floor(width/3)));
    const end=edge(text,Math.min(text.length,start+width));
    if(!spans.some(([a,b])=>a<=at && at+128<=b)) spans.push([start,end]);
  }
  return {spans,counts};
}

// Only derived offsets survive a restart. No source body, query, URL,
// account, permission, handle or answer is ever stored on disk.
async function indexed(text:string,terms:string[],from:number,width:number,scope:string):Promise<Index> {
  const calculate=()=>locate(text,terms,from,width);
  const dir=process.env.LUKAS_EVIDENCE_DIR, secret=process.env.LUKAS_EVIDENCE_KEY_HEX;
  if(!dir || !isAbsolute(dir) || !secret || !/^[a-f0-9]{64}$/i.test(secret) || !scope) return calculate();
  try {
    const info=await lstat(dir);
    if(!info.isDirectory() || (info.mode&0o077)!==0 || info.uid!==process.getuid?.()) return calculate();
    const key=Buffer.from(secret,"hex");
    const id=createHmac("sha256",key).update(JSON.stringify(["v1",scope,terms,from,width]))
      .update(text,"utf16le").digest();
    const file=join(dir,"index-"+(id.readUInt16BE(0)%512)+".bin");
    try {
      const stat=await lstat(file);
      if(stat.isFile() && stat.size<=4096 && stat.size>28 && Date.now()-stat.mtimeMs<86400000){
        const raw=await readFile(file);
        const decoder=createDecipheriv("aes-256-gcm",key,raw.subarray(0,12));
        decoder.setAAD(id);
        decoder.setAuthTag(raw.subarray(-16));
        return JSON.parse(Buffer.concat([decoder.update(raw.subarray(12,-16)),decoder.final()]).toString());
      }
    } catch { /* empty, replaced, corrupted or another document */ }
    const result=calculate();
    const iv=randomBytes(12);
    const encoder=createCipheriv("aes-256-gcm",key,iv);
    encoder.setAAD(id);
    const tmp=file+"."+iv.toString("hex");
    try {
      await writeFile(tmp,Buffer.concat([iv,encoder.update(JSON.stringify(result)),encoder.final(),encoder.getAuthTag()]),
        {mode:0o600,flag:"wx"});
      await rename(tmp,file);
    } catch { await unlink(tmp).catch(()=>{}); }
    return result;
  } catch { return calculate(); }
}

export async function collectWindows(text:string,ref:string,query:unknown,offset:unknown,scope:string) {
  if(!Array.isArray(query) || query.length<1 || query.length>8 ||
      query.some(term=>typeof term!=="string" || !term.trim() || term.length>128))
    return "Fehler: 1 bis 8 wörtliche Suchbegriffe mit jeweils maximal 128 Zeichen angeben.";
  const from=Math.min(text.length,Math.max(0,Math.floor(Number(offset)||0)));
  const terms=[...new Set<string>(query)];
  const width=800;
  const {spans,counts}=await indexed(text,terms,from,width,scope);
  return JSON.stringify({ref,from,length:text.length,counts,partial:true,
    note:"Literal matches in query order. Excerpts only. Read full passages by offset if needed.",
    excerpts:spans.map(([start,end])=>({start,end,text:text.slice(start,end)}))});
}

// Deterministic excerpts augment existing anchors, never replace them.
export function questionEvidence(text:string,question:string,start:number,end:number) {
  if(text.length>2_000_000 || end-start<1000) return "";
  const terms=[...new Set(question.slice(-2000).match(/[\p{L}\d_./-]{5,80}/gu)??[])]
    .filter(term=>/[0-9_./-]/.test(term) || /[A-Z].*[A-Z]/.test(term)).slice(0,4);
  const chunks:string[]=[];
  for(const term of terms){
    const at=text.indexOf(term,start);
    if(at<0 || at+term.length>end) continue;
    const a=edge(text,Math.max(start,at-75)), b=edge(text,Math.min(end,at+term.length+95));
    chunks.push("["+a+"–"+b+"] "+text.slice(a,b));
    if(chunks.length===2) break;
  }
  return chunks.length ? "\n[Originalauszüge]\n"+chunks.join("\n")+"\n" : "";
}
