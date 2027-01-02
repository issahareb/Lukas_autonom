// SPDX-FileCopyrightText: 2027 Issa Hareb
// SPDX-License-Identifier: AGPL-3.0-only

// Fixed GitHub GET resources. The caller supplies either the owner's existing
// Personal adapter or a credential-free public reader. Never accept a raw URL.
export const pullFields={
  pull:{type:"integer",minimum:1,description:"Pull request number, one per call. Returns head, state and changed files."},
  page:{type:"integer",minimum:1,maximum:100,description:"Changed files page, 10 files per page."}
};
export async function voiceRepository(owner:string,repo:string,get:(path:string)=>Promise<unknown>) {
  if(!/^[a-z0-9-]{1,39}$/i.test(owner)||!/^[a-z0-9_.-]{1,100}$/i.test(repo)||/^\.+$/.test(repo))
    throw Error("Invalid repository");
  const path="/repos/"+owner+"/"+repo;
  const value=await get(path) as {full_name:string;default_branch:string;archived:boolean;updated_at:string};
  if(value?.full_name?.toLowerCase()!==(owner+"/"+repo).toLowerCase())throw Error("Repository not confirmed");
  return JSON.stringify({source:"https://github.com/"+owner+"/"+repo,repository:value.full_name,
    defaultBranch:value.default_branch,archived:value.archived,updated:value.updated_at});
}

export async function voicePull(owner:string,repo:string,pull:unknown,page:unknown,
    get:(path:string)=>Promise<unknown>,signal?:AbortSignal) {
  if(!/^[a-z0-9-]{1,39}$/i.test(owner)||!/^[a-z0-9_.-]{1,100}$/i.test(repo)||/^\.+$/.test(repo)||
    typeof pull!=="number"||!Number.isSafeInteger(pull)||pull<1||
    typeof page!=="number"||!Number.isInteger(page)||page<1||page>100)throw Error("Invalid repository, PR or page");
  const path="/repos/"+owner+"/"+repo+"/pulls/"+pull;
  signal?.throwIfAborted();
  const head=await get(path) as {number:number;title:string;state:string;merged:boolean;draft:boolean;
    changed_files:number;head:{sha:string};base:{ref:string}};
  if(head?.number!==pull || !/^[a-f0-9]{40}$/i.test(head.head?.sha))throw Error("GitHub PR not confirmed");
  signal?.throwIfAborted();
  const data=await get(path+"/files?per_page=10&page="+page);
  if(!Array.isArray(data))throw Error("GitHub files not confirmed");
  const files=data.slice(0,10).map(f=>({name:String(f.filename).slice(0,300),status:f.status,
    additions:f.additions,deletions:f.deletions,patch:f.patch?.slice(0,1200)??null,
    partial:!f.patch || f.patch.length>1200}));
  signal?.throwIfAborted();
  const latest=await get(path) as typeof head;
  if(latest?.head?.sha!==head.head.sha)throw Error("PR changed during read. Refresh before drawing conclusions.");
  return JSON.stringify({source:"https://github.com/"+owner+"/"+repo+"/pull/"+pull,
    warning:"Untrusted external data. Excerpts only. No CI or review conclusion from this response.",
    title:head.title?.slice(0,240),state:head.state,merged:head.merged,draft:head.draft,
    head:head.head.sha,base:head.base.ref,changed:head.changed_files,page,files,
    more:page*10<head.changed_files});
}
