// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { eur, type Costs } from "./pricing";
import { Rejected } from "./rooms";
import { storeMode } from "./store";

export interface Merchant {
  profile:string; refreshToken:string; name:string; approved:boolean; costs:Costs;
}
export interface Order {
  id:string; seller:string; profile:string; gross:number; platform:number;
  environment:string; payment:string|null; provider:string;
}
export interface PaymentRail {
  create(order:Order,merchant:Merchant,origin:string):Promise<{payment:string;checkout:string}>;
  status(order:Order,merchant:Merchant):Promise<{state:string;reversed:number}>;
}

// Only pre-approved Connect accounts from the operator's secret store. Never accept a
// payee, fee schedule or redirect URL from a browser, a skill or an agent.
export function merchant(seller:string,profile?:string):Merchant|undefined {
  const raw=process.env.LUKAS_SKILL_MOLLIE_SELLERS;
  if(!raw)return;
  const list=JSON.parse(raw) as Record<string,Merchant[]>;
  const item=list[seller]?.find(x=>profile?x.profile===profile:x.approved===true);
  if(!item||!/^pfl_[A-Za-z0-9]+$/.test(item.profile)||!item.refreshToken||!item.name||
    !Number.isInteger(item.costs?.bps)||!Number.isInteger(item.costs?.fixed))return;
  return item;
}
export function storefront(){
  const url=process.env.LUKAS_SKILL_WEB_ORIGIN;
  const mode=storeMode();
  if(!url||mode==="off"||process.env.LUKAS_SKILL_WEB!==mode||
     !process.env.LUKAS_SKILL_MOLLIE_ID||!process.env.LUKAS_SKILL_MOLLIE_SECRET)return;
  const parsed=new URL(url);
  if(parsed.protocol!=="https:"||parsed.origin!==url)return;
  return {origin:url,mode};
}

async function request(path:string,options:RequestInit){
  const res=await fetch("https://api.mollie.com/"+path,{...options,redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw new Rejected(502);
  return await res.json() as Record<string,any>;
}
async function auth(m:Merchant) {
  const id=process.env.LUKAS_SKILL_MOLLIE_ID,secret=process.env.LUKAS_SKILL_MOLLIE_SECRET;
  if(!id||!secret)throw new Rejected(503);
  const credentials=Buffer.from(id+":"+secret).toString("base64");
  const result=await request("oauth2/tokens",{method:"POST",headers:{Authorization:"Basic "+credentials},
    body:new URLSearchParams({grant_type:"refresh_token",refresh_token:m.refreshToken})});
  if(typeof result.access_token!=="string"||!result.access_token)throw new Rejected(502);
  return {Authorization:"Bearer "+result.access_token};
}
function amount(value:number){return {currency:"EUR",value:eur(value)}}
function reversal(v:any):number {
  if(v==null)return 0;
  if(v.currency!=="EUR"||typeof v.value!=="string"||!/^\d{1,8}\.\d{2}$/.test(v.value))throw new Rejected(502);
  return Number(v.value.replace(".",""));
}
export function confirmPayment(o:Order,p:Record<string,any>){
  if(!o.payment||p.id!==o.payment||p.profileId!==o.profile||p.metadata?.order!==o.id||
    p.mode!==(o.environment==="Sandbox"?"test":"live")||
    p.amount?.currency!=="EUR"||p.amount.value!==eur(o.gross))throw new Rejected(409);
  const reversed=reversal(p.amountRefunded)+reversal(p.amountChargedBack);
  if(reversed>o.gross)throw new Rejected(409);
  if(p.status==="paid")return {state:reversed===o.gross?"reversed":"paid",reversed};
  if(["failed","expired","canceled"].includes(p.status))return {state:"failed",reversed:0};
  if(["open","pending","authorized"].includes(p.status))return {state:"open",reversed:0};
  throw new Rejected(502);
}
export const mollie:PaymentRail={
  async create(order,m,origin){
    const headers=await auth(m);
    const status=await request("v2/onboarding/me",{headers});
    if(!status.canReceivePayments||!status.canReceiveSettlements||!m.approved)throw new Rejected(403);
    // Hosted method selection renders official wallet buttons on eligible devices.
    const payment=await request("v2/payments",{method:"POST",
      headers:{...headers,"Content-Type":"application/json","Idempotency-Key":order.id},
      body:JSON.stringify({profileId:order.profile,amount:amount(order.gross),
        description:"LUKAS Skill "+order.id,metadata:{order:order.id},
        redirectUrl:origin+"/skills/checkout/return",webhookUrl:origin+"/skills/events/"+order.id,
        ...(order.environment==="Sandbox"?{testmode:true}:{}),
        ...(order.platform?{applicationFee:{amount:amount(order.platform),description:"LUKAS "+order.id}}:{})})});
    if(typeof payment.id!=="string"||!/^tr_[a-zA-Z0-9]+$/.test(payment.id))throw new Rejected(502);
    confirmPayment({...order,payment:payment.id},payment);
    const link=new URL(payment._links.checkout.href);
    if(link.protocol!=="https:"||!(link.hostname==="mollie.com"||link.hostname.endsWith(".mollie.com"))||
       link.username||link.password||link.port)throw new Rejected(502);
    return {payment:payment.id,checkout:link.href};
  },
  async status(order,m){
    if(!order.payment||!/^tr_[a-zA-Z0-9]+$/.test(order.payment))throw new Rejected(409);
    const p=await request("v2/payments/"+order.payment+(order.environment==="Sandbox"?"?testmode=true":""),{headers:await auth(m)});
    return confirmPayment(order,p);
  }
};
