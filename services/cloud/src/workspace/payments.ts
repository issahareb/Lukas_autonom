// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Costs } from "./pricing";
import { Rejected } from "./rooms";
import { storeMode } from "./store";

export interface Merchant {
  profile:string; name:string; approved:boolean; costs:Costs;
}
export interface Order {
  id:string; seller:string; profile:string; gross:number; platform:number;
  environment:string; payment:string|null; provider:string;
}
export interface PaymentRail {
  prepare(order:Order):Promise<{payment:string;clientSecret:string}>;
  status(order:Order):Promise<{state:string;reversed:number}>;
  cancel(order:Order):Promise<void>;
}

// Only operator-approved, onboarded sellers. Never take a Connect account from the browser.
const accountId=/^acct_[a-zA-Z0-9]{1,64}$/;
const intentId=/^pi_[a-zA-Z0-9]{1,128}$/;
export function merchant(seller:string):Merchant|undefined {
  const raw=process.env.LUKAS_SKILL_STRIPE_SELLERS;
  if(!raw)return;
  const item=(JSON.parse(raw) as Record<string,Merchant>)[seller];
  if(!item||item.approved!==true||!accountId.test(item.profile)||typeof item.name!=="string"||
     !item.name.trim()||item.name.length>150||!Number.isInteger(item.costs?.bps)||
     !Number.isInteger(item.costs?.fixed)||item.costs.bps<0||item.costs.bps>4000||
     item.costs.fixed<0||item.costs.fixed>10000)return;
  return item;
}

function secret(mode:string){
  const key=process.env.LUKAS_SKILL_STRIPE_SECRET;
  const prefix=mode==="Production"?"sk_live_":mode==="Sandbox"?"sk_test_":null;
  if(!prefix||!key?.startsWith(prefix))throw new Rejected(503);
  return key;
}

export function storefront(){
  const url=process.env.LUKAS_SKILL_WEB_ORIGIN, mode=storeMode();
  const publishable=process.env.LUKAS_SKILL_STRIPE_PUBLIC;
  if(!url||mode==="off"||process.env.LUKAS_SKILL_WEB!==mode||
     !publishable?.startsWith(mode==="Production"?"pk_live_":"pk_test_")||
     !process.env.LUKAS_SKILL_STRIPE_WEBHOOK?.startsWith("whsec_"))return;
  try{
    const parsed=new URL(url);
    if(parsed.protocol!=="https:"||parsed.origin!==url)return;
    secret(mode);
    return {origin:url,mode,publishable};
  }catch{return}
}

async function request(o:Order,path:string,params?:URLSearchParams,key?:string,platform=false){
  if(!accountId.test(o.profile)||o.provider!=="stripe"||o.environment!==storeMode())throw new Rejected(409);
  const headers:Record<string,string>={Authorization:"Bearer "+secret(o.environment),
    "Stripe-Version":"2025-09-30.clover"};
  if(!platform)headers["Stripe-Account"]=o.profile;
  if(key)headers["Idempotency-Key"]=key;
  const response=await fetch("https://api.stripe.com/v1/"+path,{
    method:params?"POST":"GET",headers,body:params,redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Rejected(502);
  return await response.json() as Record<string,any>;
}
export function intentParams(o:Order) {
  // card also enables the native card wallets. No Link, Customer, receipt_email or stored method.
  const body=new URLSearchParams({currency:"eur",amount:String(o.gross),"payment_method_types[]":"card",
    "metadata[order]":o.id,"metadata[merchant]":o.profile,"metadata[product]":"lukas_skill",
    description:"LUKAS Skill "+o.id,capture_method:"automatic"});
  if(o.platform)body.set("application_fee_amount",String(o.platform));
  return body;
}
function paymentPath(o:Order){
  if(!o.payment||!intentId.test(o.payment))throw new Rejected(409);
  return "payment_intents/"+o.payment;
}
function match(o:Order,p:Record<string,any>){
  if(!o.payment||!intentId.test(o.payment)||p.id!==o.payment||p.object!=="payment_intent"||
    p.metadata?.order!==o.id||p.metadata?.merchant!==o.profile||p.metadata?.product!=="lukas_skill"||
    p.livemode!==(o.environment==="Production")||p.amount!==o.gross||p.currency!=="eur"||
    (p.application_fee_amount??0)!==o.platform||p.capture_method!=="automatic"||
    !Array.isArray(p.payment_method_types)||p.payment_method_types.length!==1||p.payment_method_types[0]!=="card")
    throw new Rejected(409);
}
export function confirmPayment(o:Order,p:Record<string,any>,disputes?:Record<string,any>){
  match(o,p);
  if(p.status==="canceled")return {state:"failed",reversed:0};
  if(["requires_payment_method","requires_confirmation","requires_action","processing"].includes(p.status))
    return {state:"open",reversed:0};
  const charge=p.latest_charge;
  if(p.status!=="succeeded"||p.amount_received!==o.gross||charge?.payment_intent!==o.payment||
    charge.paid!==true||charge.captured!==true||charge.amount_captured!==o.gross||charge.currency!=="eur"||
    !Number.isSafeInteger(charge.amount_refunded)||charge.amount_refunded<0||charge.amount_refunded>o.gross)
    throw new Rejected(409);
  let reversed=charge.amount_refunded;
  if(charge.disputed===true){
    if(!Array.isArray(disputes?.data)||!disputes.data.length||disputes.has_more!==false)throw new Rejected(503);
    for(const dispute of disputes.data){
      if(dispute.charge!==charge.id||dispute.currency!=="eur"||!Number.isSafeInteger(dispute.amount)||
        dispute.amount<=0||dispute.amount>o.gross)throw new Rejected(409);
      if(["won","warning_closed","warning_under_review","warning_needs_response","prevented"].includes(dispute.status))continue;
      if(!["lost","needs_response","under_review"].includes(dispute.status))throw new Rejected(503);
      reversed=Math.min(o.gross,reversed+dispute.amount);
    }
  }else if(charge.disputed!==false)throw new Rejected(409);
  return {state:reversed===o.gross?"reversed":"paid",reversed};
}

export const stripe:PaymentRail={
  async prepare(o){
    const account=await request(o,"accounts/"+o.profile,undefined,undefined,true);
    if(account.id!==o.profile||account.charges_enabled!==true||account.payouts_enabled!==true||
       account.capabilities?.card_payments!=="active")throw new Rejected(403);
    const p=o.payment?await request(o,paymentPath(o)):
      await request(o,"payment_intents",intentParams(o),"skill-intent-"+o.id);
    match({...o,payment:p.id},p);
    if(!["requires_payment_method","requires_confirmation","requires_action"].includes(p.status)||
       typeof p.client_secret!=="string"||!p.client_secret.startsWith(p.id+"_secret_"))throw new Rejected(409);
    return {payment:p.id as string,clientSecret:p.client_secret as string};
  },
  async cancel(o){
    const p=await request(o,paymentPath(o)+"/cancel",new URLSearchParams({cancellation_reason:"abandoned"}),"skill-cancel-"+o.id);
    match(o,p);
    if(p.status!=="canceled")throw new Rejected(409);
  },
  async status(o){
    const p=await request(o,paymentPath(o)+"?expand%5B%5D=latest_charge");
    const disputes=p.latest_charge?.disputed===true?
      await request(o,"disputes?payment_intent="+o.payment+"&limit=100"):undefined;
    return confirmPayment(o,p,disputes);
  }
};
