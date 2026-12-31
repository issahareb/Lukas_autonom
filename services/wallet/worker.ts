// SPDX-License-Identifier: AGPL-3.0-only
import express, { type ErrorRequestHandler } from "express";
import { chmodSync,lstatSync,unlinkSync } from "node:fs";
import { pool } from "@workspace/db";
import walletRoutes from "../../artifacts/api-server/src/routes/wallet";
import browserRoutes from "../../artifacts/api-server/src/routes/browser-view";
import { placeholders, useWallet, walletForPlan } from "../../artifacts/api-server/src/lib/wallet";
import { WALLET_TENANT as tenant,walletStamp } from "../../artifacts/api-server/src/lib/wallet-scope";
import { browserServiceCall } from "../../artifacts/api-server/src/lib/browser-service";
import { dispatch,type Backend } from "./protocol";

const backend:Backend={
  tenant,
  async stamp(){
    return walletStamp((await pool.query("SELECT id,revision FROM lukas_wallet WHERE tenant_id=$1",[tenant])).rows);
  },
  async claim(id,digest,until){
    const row=await pool.query(`INSERT INTO wallet_receipts(tenant_id,approval_id,digest)
      SELECT $1,$2,$3 WHERE clock_timestamp()<to_timestamp($4::double precision/1000)
      ON CONFLICT DO NOTHING RETURNING approval_id`,[tenant,id,digest,until]);
    return row.rowCount===1;
  },
  tool:useWallet,
  async operate(input,version){
    const tresor=await walletForPlan(input,version);
    const fields=placeholders(input.schritte);
    if(!fields.length || fields.some(k=>!Object.hasOwn(tresor,k))) throw Error("Missing field");
    return browserServiceCall<import("../../artifacts/api-server/src/lib/browser").OperationResult>("operate",{
      sitzung:String(input.sitzung??"standard"),schritte:input.schritte,tresor
    });
  },
};
const refuse:ErrorRequestHandler=(_err,_req,res,_next)=>{res.status(503).json({error:"Wallet unavailable"});};
function serve(app:express.Express,path:string){
  const existing=lstatSync(path,{throwIfNoEntry:false});
  if(existing?.isSocket()) unlinkSync(path);
  app.use(refuse);
  const server=app.listen(path,()=>chmodSync(path,0o666));
  server.requestTimeout=15000;
  server.maxConnections=32;
  return server;
}
const broker=express(), owner=express();
for(const app of [broker,owner]){
  app.disable("x-powered-by");
  app.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
  app.use(express.json({limit:"128kb",inflate:false}));
}
broker.post("/v1",async(req,res)=>{
  try{res.json({result:await dispatch(req.body,backend)});}
  catch{res.status(409).json({error:"Wallet request refused"});}
});
// The owner socket is mounted only on the mTLS gateway, never on the API container.
owner.use("/api",walletRoutes,browserRoutes);
void backend.stamp().then(()=>{
  const servers=[serve(broker,"/run/wallet-api/broker.sock"),serve(owner,"/run/wallet-owner/owner.sock")];
  const stop=()=>{ for(const server of servers) server.close(); void pool.end(); };
  process.once("SIGTERM",stop);
  process.once("SIGINT",stop);
}).catch(()=>{console.error("Wallet database unavailable");process.exit(1);});
