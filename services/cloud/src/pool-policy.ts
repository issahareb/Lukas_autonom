// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export const targetEUR = 8;
export const spendFraction = 0.90;

export function safeAmount(value:number) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error("Invalid metered amount");
  return value;
}

// Never round a budget up. Known losses and uncovered late costs consume the
// existing safety margin first. Holds and estimates already enter spend in full.
export function limits(customers:number, exits:number, rate:number, risk:number, spend:number) {
  [customers,exits,risk,spend].forEach(safeAmount);
  if (exits>customers || !Number.isFinite(rate) || rate<0.1 || rate>10) throw Error("Invalid pool inputs");
  // Convert the shortest decimal representation without a binary floating
  // point rounding step. Valid rates are between 0.1 and 10 (no exponent).
  const [whole,fraction=""]=String(rate).split(".");
  const unit=Number(BigInt(whole+fraction)*BigInt(targetEUR*1e6)/(10n**BigInt(fraction.length)));
  const target=safeAmount(unit*customers);
  const ordinary=Number(BigInt(target)*9n/10n);
  const ceiling=Math.max(0,Math.min(ordinary,unit*(customers-exits)-risk));
  const remaining=Math.max(0,ceiling-spend);
  const base=customers ? Math.floor(ceiling/customers) : 0;
  // Keep the existing opening protection throughout the month. Time alone
  // cannot give another user somebody's protected share.
  const protectedShare=Math.ceil(base*0.75);
  return {target,ordinary,ceiling,remaining,base,protectedShare};
}

export function fairRoom(c: ReturnType<typeof limits>, n:number, progress:number, own:number, kept:number, member:boolean) {
  let room=Math.max(0,c.remaining-kept), extra=0;
  if (member && n>1 && room>0) {
    const surplus=Math.max(0,c.remaining-c.ceiling*(1-progress));
    extra=Math.floor(Math.min(c.base*0.5,surplus/n+Math.max(0,own-c.base)));
    room=Math.min(room,Math.max(0,c.base+Math.floor(c.base*progress*1.5)+extra-own));
  }
  return {room,extra};
}

// Only a signed, paid current transaction funds the portfolio. Access through
// grace and the historical conversion date remain separate concepts.
export function paidPeriod(t:Record<string,unknown>) {
  const from=Number(t.purchaseDate), until=Number(t.expiresDate), signed=Number(t.signedDate);
  if (t.environment!=="Production" || t.inAppOwnershipType!=="PURCHASED" || t.revocationDate ||
      !Number.isSafeInteger(t.price) || Number(t.price)<=0 || !/^[A-Z]{3}$/.test(String(t.currency??"")) ||
      !/^\d{1,40}$/.test(String(t.transactionId??"")) ||
      ![from,until,signed].every(x=>Number.isSafeInteger(x) && x>0 && x<=8640000000000000) ||
      from>signed || until<=from) return;
  return {from:new Date(from),until:new Date(until),transaction:String(t.transactionId)};
}

// Keep the provisioned shape and the upper bound for metering in sync.
export const computerResources = { cpu: 2, memoryGB: 4 } as const;

export function meterDelta(prev:{up:number;cpu:number}, sample:{up:number;cpu:number;gb:number}) {
  [prev.up,prev.cpu,sample.up,sample.cpu,sample.gb].forEach(x=>{
    if(!Number.isFinite(x)||x<0) throw Error("Invalid computer reading");
  });
  return safeAmount(Math.ceil((Math.max(0,sample.up-prev.up)*sample.gb*463 + Math.max(0,sample.cpu-prev.cpu)*926)/60));
}


// Split the discretionary balance among distinct concurrent claimants.
// Count previously received excess before distributing the remaining room.
// A caller keeps its own unused protection even when peers are queued.
export function sharedRoom(room:number, own:number, floor:number, remaining:number,
  allProtected:number, peers:number, alreadyShared:number) {
  if(peers<2) return room;
  const free=Math.max(0,remaining-allProtected);
  const fair=floor+Math.floor(safeAmount(free+alreadyShared)/peers);
  return Math.min(room,Math.max(0,fair-own));
}
