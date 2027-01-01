// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { PoolClient } from "pg";
import { Rejected } from "./rooms";

// The clock belongs to the whole marketplace. Never use signup, deployment or settlement time.
export function day(value:unknown):string {
  if(typeof value!=="string" || !/^20\d\d-\d\d-\d\d$/.test(value) ||
     !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value)
    throw new Rejected();
  return value;
}
export function regularFrom(start:string) {
  const d=new Date(day(start)), month=d.getUTCMonth()+6, year=d.getUTCFullYear();
  const last=new Date(Date.UTC(year,month+1,0)).getUTCDate();
  return new Date(Date.UTC(year,month,Math.min(last,d.getUTCDate()))).toISOString().slice(0,10);
}
export function rate(start:string,soldOn:string) {
  if(day(soldOn)<day(start)) throw new Rejected(409);
  return soldOn<regularFrom(start)?0:300;
}
export async function launch(db:PoolClient):Promise<string|null>{
  const configured=process.env.LUKAS_SKILL_LAUNCH_UTC;
  const read=async()=> (await db.query("SELECT launch_day FROM desk_market_clock WHERE singleton")).rows[0]?.launch_day as string|undefined;
  let pinned=await read();
  if(!pinned && configured){
    await db.query("INSERT INTO desk_market_clock(singleton,launch_day) VALUES(true,$1) ON CONFLICT DO NOTHING",[day(configured)]);
    pinned=await read();
  }
  if(configured && configured!==pinned)throw new Rejected(409);
  return pinned??null;
}
export function minor(input:unknown) {
  if(typeof input!=="string" || !/^[1-9]\d{0,7}$/.test(input))throw new Rejected();
  return Number(input);
}
export function fee(n:number,bps:number){return Math.floor((n*bps+5000)/10000)}
export function eur(n:number){return Math.floor(n/100)+"."+String(n%100).padStart(2,"0")}

export type Costs={bps:number;fixed:number};
export function webAmounts(gross:number,commission:number,costs:Costs){
  const platform=fee(gross,commission), processor=fee(gross,costs.bps)+costs.fixed;
  return {gross,platform,processor,creator:gross-platform-processor};
}
// Two independently rounded fees can jump together. Search from a proven lower bound.
export function webPrice(target:number,commission:number,costs:Costs){
  if(!Number.isSafeInteger(target)||target<1||target>99999999||![0,300].includes(commission)||
     !Number.isInteger(costs.bps)||costs.bps<0||costs.bps>4000||
     !Number.isInteger(costs.fixed)||costs.fixed<0||costs.fixed>10000) throw new Rejected();
  const floor=Math.ceil((target+costs.fixed-1)*10000/(10000-commission-costs.bps));
  for(let gross=Math.max(100,floor);gross<=99999999;gross++){
    const q=webAmounts(gross,commission,costs);
    if(q.creator>=target)return q;
  }
  throw new Rejected();
}
// Estimate only. StoreKit supplies the actual price point, Apple reports supply the proceeds.
export function applePrice(target:number,commission:number,appleBps:number,vatBps:number){
  const beforeSplit=Math.ceil(target*10000/(10000-commission));
  const price=Math.ceil(beforeSplit*(10000+vatBps)/(10000-appleBps));
  return {gross:price,creator:target,platform:beforeSplit-target,appleBps,vatBps};
}
export function preview(target:number,start:string|null,now:string,costs:Costs){
  const appleBps=process.env.LUKAS_SKILL_APPLE_BPS==="1500"?1500:3000;
  const vatBps=1900; // illustrative German storefront
  const quote=(bps:number)=>({bps,web:webPrice(target,bps,costs),apple:applePrice(target,bps,appleBps,vatBps)});
  return {target,regularFrom:start?regularFrom(start):null,live:!!start && now>=start,
    current:quote(start && now>=start?rate(start,now):0),regular:quote(300)};
}
