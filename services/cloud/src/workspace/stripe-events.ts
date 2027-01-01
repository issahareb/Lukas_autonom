// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Express, RequestHandler } from "express";
import { raw } from "express";
import type { Pool } from "pg";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Rejected } from "./rooms";
import { storeMode } from "./store";
import { syncOrder } from "./checkout";

export function signedEvent(bytes:Buffer,signature:string,secret:string,now=Math.floor(Date.now()/1000)){
  const fields=signature.split(",").map(field=>field.trim());
  const times=fields.filter(field=>field.startsWith("t="));
  const stamp=times[0]?.slice(2);
  if(!Buffer.isBuffer(bytes)||times.length!==1||!/^\d{1,12}$/.test(stamp)||
    Math.abs(now-Number(stamp))>300)throw new Rejected();
  const expected=createHmac("sha256",secret).update(stamp+".").update(bytes).digest();
  if(!fields.some(field=>/^v1=[a-f0-9]{64}$/i.test(field)&&
      timingSafeEqual(expected,Buffer.from(field.slice(3),"hex"))))throw new Rejected();
  return JSON.parse(bytes.toString("utf8"));
}

// Connect snapshot events for connected accounts. Register before express.json().
// Other products on the same merchant account are deliberately ignored.
export function stripeEvents(app:Express,pool:Pool,limit:RequestHandler){
  app.post("/skills/events/stripe",limit,raw({type:"application/json",limit:"256kb",inflate:false}),async(req,res)=>{
    const signingSecret=process.env.LUKAS_SKILL_STRIPE_WEBHOOK,mode=storeMode();
    if(!signingSecret?.startsWith("whsec_")||mode==="off")return void res.sendStatus(404);
    let event;
    try{event=signedEvent(req.body,req.get("stripe-signature")??"",signingSecret)}
    catch{return void res.sendStatus(400)}
    if(!event||event.livemode!==(mode==="Production")||typeof event.account!=="string")
      return void res.sendStatus(204);
    const object=event.data?.object;
    const payment=object?.object==="payment_intent"?object.id:object?.payment_intent;
    if(typeof payment!=="string"||!/^pi_[a-zA-Z0-9]+$/.test(payment))return void res.sendStatus(204);
    try{
      const row=(await pool.query(`SELECT id FROM desk_web_orders WHERE provider='stripe'
        AND environment=$1 AND payment=$2 AND profile=$3`,[mode,payment,event.account])).rows[0];
      if(row)await syncOrder(pool,row.id,payment);
      res.sendStatus(204);
    }catch{res.sendStatus(503)}
  });
}
