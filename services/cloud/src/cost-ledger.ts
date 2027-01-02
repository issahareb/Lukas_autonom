// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
type Row = {activity:string; background:boolean; boundMicros:string; booked:number; estimated:number; pending:number};
const categories = ["speech-input","speech-output","telephony","live-audio","video","live-video",
  "video-traffic","computer","background","infrastructure","storage","fees"];
export function summarizeLedger(rows:readonly Row[], rate?:number) {
  let total=0n, booked=0, estimated=0, held=0, background=0n;
  const seen=new Set<string>();
  for (const row of rows) {
    const bound=BigInt(row.boundMicros);
    if (bound < 0n) throw Error("Negative ledger row");
    total+=bound;
    booked+=row.booked;
    estimated+=row.estimated;
    held+=row.pending;
    seen.add(row.activity==="operator-computer" ? "computer" : row.activity);
    // This is a second view, never an additional line item.
    if (row.background || row.activity==="background-service") {
      background+=bound;
      seen.add("background");
    }
  }
  const eur=rate && Number.isFinite(rate) && rate>0 ? Number(total)/1e6/rate : null;
  return {period:"UTC-month",currency:"USD",booked,estimated,held,boundMicros:total.toString(),
    boundEUR:eur,backgroundSubsetMicros:background.toString(),
    noEntries:categories.filter(key=>!seen.has(key)),hasUnsettled:estimated>0 || held>0,
    unclassified:seen.has("other"),scope:"recorded-paid-charges"};
}

// Exact decimal arithmetic for metered services. Supply cumulative usage
// ONCE per provider line. Do not mix a provider invoice with the same meter.
export function meteredMicros(units:number, microsPerBlock:number, block:number) {
  if (![units,microsPerBlock,block].every(n=>Number.isSafeInteger(n)&&n>=0) || !block)
    throw Error("Invalid meter");
  const count=BigInt(block);
  const cost=Number((BigInt(units)*BigInt(microsPerBlock)+count-1n)/count);
  if (!Number.isSafeInteger(cost)) throw Error("Meter overflow");
  return cost;
}
