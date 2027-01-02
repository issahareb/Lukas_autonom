// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

// All GitHub traffic originates here. No transport URL, token, hooks or git
// configuration supplied by the working copy is used for online requests.
export const validRepo = (s:string) => /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/.test(s);
export const validRef = (s:string) => /^[\w][\w./-]{0,150}$/.test(s) && !s.includes("..") &&
  !s.split("/").some(part=>!part || part.startsWith(".") || part.endsWith(".lock") || part.endsWith("."));
const oid = (s:unknown):s is string => typeof s==="string" && /^[a-f0-9]{40}$/.test(s);
export async function bounded(r:Response, max:number) {
  if (!r.ok || !r.body) throw Error("Remote request refused");
  const reader=r.body.getReader(), chunks:Buffer[]=[];
  let size=0;
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) return Buffer.concat(chunks,size);
      size+=value.length;
      if (size>max) throw Error("Response too large");
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(()=>{}); }
}
export function shallowRequest(commit:string) {
  if (!oid(commit)) throw Error("Invalid commit");
  const pkt=(line:string)=>(line.length+4).toString(16).padStart(4,"0")+line;
  return pkt("want "+commit+" ofs-delta\n")+pkt("deepen 1\n")+"0000"+pkt("done\n");
}
export function unpack(bytes:Buffer, commit:string) {
  const pos=bytes.indexOf("0008NAK\nPACK");
  if (pos<0 || pos>512 || !["0000","0034shallow "+commit+"0000","0035shallow "+commit+"\n0000"].includes(bytes.subarray(0,pos).toString()))
    throw Error("Invalid pack");
  return bytes.subarray(pos+8);
}

export type Origin = { repo:string; base:string; commit:string };
export function selectedFiles(raw:string,selection:string){
  if(!selection)return raw;
  const paths=JSON.parse(selection),files=JSON.parse(raw);
  if(!Array.isArray(paths)||!Array.isArray(files)||!paths.length||paths.length>100||paths.some(p=>typeof p!=="string")||new Set(paths).size!==paths.length)throw Error("Check file selection");
  const matches=files.filter(f=>paths.includes(f.path));
  if(matches.length!==paths.length)throw Error("Changes no longer match");
  return JSON.stringify(matches);
}

export function review(origin:Origin, branch:string, raw:string) {
  if (!validRepo(origin.repo) || !validRef(origin.base) || !oid(origin.commit) ||
      !validRef(branch) || !branch.startsWith("lukas/") || branch===origin.base) throw Error("Invalid destination");
  const files=JSON.parse(raw);
  if (!Array.isArray(files) || !files.length || files.length>100) throw Error("Nothing to publish or too many changes");
  const seen=new Set<string>();
  const tree=files.map(f=>{
    const p=f?.path;
    if (typeof p!=="string" || p.length>500 || /[\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(p) ||
        p.split("/").some(s=>!s || /^\.\.?$|^\.git$|^\.env(?:\.|$)|^\.npmrc$|^id_rsa$|\.(?:pem|p12|key)$/i.test(s)) ||
        /^\.github\/workflows\//i.test(p) || seen.has(p.toLowerCase())) throw Error("Sensitive or ambiguous path");
    seen.add(p.toLowerCase());
    if (f.remove===true) return {path:p,type:"blob",mode:"100644",sha:null};
    if (!["100644","100755"].includes(f.mode) || typeof f.content!=="string" || f.content.includes("\0") ||
        /-----BEGIN [\w ]*PRIVATE KEY|github_pat_|gh[pousr]_[A-Za-z0-9]{20,}/.test(f.content))
      throw Error("Review regular text files only");
    return {path:p,type:"blob",mode:f.mode,content:f.content};
  });
  const preview=JSON.stringify({repo:origin.repo,base:origin.base,commit:origin.commit,branch,tree},null,2);
  if (Buffer.byteLength(preview)>240000) throw Error("Review too large");
  return {tree,preview,hash:createHash("sha256").update(preview).digest("hex")};
}

export function github(repo:string, token:string, signal:AbortSignal, transport=fetch) {
  if (!validRepo(repo) || token && !/^[a-zA-Z0-9_]{20,300}$/.test(token)) throw Error("Invalid GitHub settings");
  const auth:Record<string,string>=token?{Authorization:"Bearer "+token}:{};
  const api=async(path:string, data?:unknown)=>{
    signal.throwIfAborted();
    const res=await transport("https://api.github.com/repos/"+repo+path,{
      redirect:"error", signal, method:data?"POST":"GET",
      headers:{...auth,Accept:"application/vnd.github+json","Content-Type":"application/json","User-Agent":"Lukas-Projects"},
      ...(data?{body:JSON.stringify(data)}:{})
    });
    return JSON.parse((await bounded(res,2_000_000)).toString());
  };
  async function head(base:string) {
    if (!validRef(base)) throw Error("Invalid base");
    const result=await api("/git/ref/heads/"+base);
    if (result.ref!=="refs/heads/"+base || !oid(result.object?.sha)) throw Error("Invalid ref");
    return result.object.sha as string;
  }
  return {
    async clone(base:string) {
      const commit=await head(base);
      const response=await transport("https://github.com/"+repo+".git/git-upload-pack",{
        method:"POST",signal,redirect:"error",body:shallowRequest(commit),
        headers:{"Content-Type":"application/x-git-upload-pack-request",Accept:"application/x-git-upload-pack-result",
          "User-Agent":"git/2.39.0",...(token?{Authorization:"Basic "+Buffer.from("x-access-token:"+token).toString("base64")}:{})}
      });
      return {repo,base,commit,pack:unpack(await bounded(response,64*1024*1024),commit)};
    },
    async publish(origin:Origin,branch:string,raw:string,confirmed:string) {
      const {tree,hash}=review(origin,branch,raw);
      if (!token || repo!==origin.repo || hash!==confirmed || await head(origin.base)!==origin.commit)
        throw Error("Review changed");
      const parent=await api("/git/commits/"+origin.commit);
      if (!oid(parent.tree?.sha)) throw Error("Missing base tree");
      const next=await api("/git/trees",{base_tree:parent.tree.sha,tree});
      if (!oid(next.sha)) throw Error("Missing tree");
      const title="Lukas · "+branch;
      const commit=await api("/git/commits",{tree:next.sha,parents:[origin.commit],message:title+" [skip ci]"});
      if (!oid(commit.sha)) throw Error("Missing commit");
      // Create only. No force updates, merges, reruns or automatic retries.
      const ref=await api("/git/refs",{ref:"refs/heads/"+branch,sha:commit.sha});
      if (ref.object?.sha!==commit.sha || await head(branch)!==commit.sha) throw Error("Check branch before continuing");
      const pr=await api("/pulls",{title,base:origin.base,head:branch,draft:true});
      if (pr.draft!==true || pr.head?.sha!==commit.sha || !Number.isSafeInteger(pr.number)) throw Error("Verify pull request");
      return "https://github.com/"+repo+"/pull/"+pr.number;
    }
  };
}
