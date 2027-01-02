// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Administrative import from already reconciled finance data. Never mounted as a customer API.
// This file has no side effects on import. Do not book a retail price as developer proceeds.
import type { Pool } from "pg";
import { day } from "./pricing";
import { bookNet, productID } from "./store";

export interface NetStatement {
  report: string;
  period: string;
  rows: {line:string; product:string; currency:string; netMinor:string; soldOn?:string; correctionOf?:string}[];
}
export function prepareStatement(statement:NetStatement){
  if(!/^[a-zA-Z0-9._-]{1,60}$/.test(statement.report)||
     !/^\d{4}-(0[1-9]|1[0-2])$/.test(statement.period)||!Array.isArray(statement.rows))throw Error("Invalid statement");
  const refs=new Set<string>();
  return statement.rows.map(row=>{
    if(!/^[a-zA-Z0-9._-]{1,60}$/.test(row.line)||!productID.test(row.product)||
      !/^[A-Z]{3}$/.test(row.currency)||!/^(-?[1-9]\d{0,14}|0)$/.test(row.netMinor))throw Error("Bad settlement row");
    if(row.correctionOf!==undefined){
      if(typeof row.correctionOf!=="string"||!row.correctionOf.trim()||row.correctionOf.length>180||row.soldOn!==undefined)throw Error("Invalid correction");
    }else if(row.soldOn!==undefined)day(row.soldOn);
    const reference=[statement.period,statement.report,row.line].join("/");
    if(refs.has(reference))throw Error("Duplicate line");
    refs.add(reference);
    return {...row,reference,net:BigInt(row.netMinor)};
  });
}
export async function postStatement(pool:Pool, statement:NetStatement) {
  const rows=prepareStatement(statement);
  const receipts=[];
  // Every line is independently idempotent. Resume a partial import with the original references.
  for(const entry of rows)receipts.push(await bookNet(pool,entry.reference,entry.product,entry.currency,entry.net,entry.soldOn,entry.correctionOf));
  return receipts;
}
