// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { executeSource } from "./sources.mjs";

const tenant = randomUUID();
const config = {
  ENTERPRISE_GRAPH_TENANT:tenant,
  ENTERPRISE_GRAPH_CLIENT:randomUUID(),
  ENTERPRISE_GRAPH_SECRET:randomUUID(),
  ENTERPRISE_GRAPH_MAILBOX:randomUUID(),
  ENTERPRISE_GRAPH_SITE:"qa.sharepoint.com,"+randomUUID()+","+randomUUID(),
  ENTERPRISE_GRAPH_LIST:randomUUID(),
};
const original = globalThis.fetch;
let tokens=0, reads=0;
try {
  globalThis.fetch=async (target,init)=>{
    assert.equal(init.redirect,"error");
    if (target==="https://login.microsoftonline.com/"+tenant+"/oauth2/v2.0/token") {
      tokens++;
      assert.equal(init.method,"POST");
      assert.equal(init.body.get("scope"),"https://graph.microsoft.com/.default");
      return Response.json({access_token:"fixture"});
    }
    assert.equal(init.method??"GET","GET");
    const u=new URL(target);
    assert.equal(u.origin,"https://graph.microsoft.com");
    assert.equal(u.pathname,reads===0 ? "/v1.0/users/"+config.ENTERPRISE_GRAPH_MAILBOX+"/mailFolders/inbox/messages" :
      "/v1.0/sites/"+config.ENTERPRISE_GRAPH_SITE+"/lists/"+config.ENTERPRISE_GRAPH_LIST+"/items");
    assert.equal(u.searchParams.get("$top"),"50");
    assert.ok(!target.includes("Suchwort"));
    reads++;
    return Response.json({value:[{id:"1",subject:"Suchwort",fields:{Title:"Suchwort",Private:"blocked"}}],
      "@odata.nextLink":"https://ignored.invalid/"});
  };
  for (const [agent,tool] of [["mail","search_mail"],["project","search_projects"]]) {
    const input={agent,tool,config,query:"Suchwort",user:{active:true,id:"owner",role:"owner",agents:[agent]}};
    const result=await executeSource(input);
    assert.equal(result.records.length,1);
    assert.ok(!JSON.stringify(result).includes("blocked"));
    for (const changes of [{agents:[]},{id:"another"},{role:"employee"},{active:false}]) {
      await assert.rejects(executeSource({...input,user:{...input.user,...changes}}),/verweigert/);
    }
    await assert.rejects(executeSource({...input,config:{...config,ENTERPRISE_GRAPH_TENANT:"x/path"}}),/Konfiguration/);
  }
  assert.equal(reads,2);
  assert.equal(tokens,2);
  console.log("PASS Outlook and SharePoint bounded reads, field filtering and access checks");
} finally {
  globalThis.fetch=original;
}
