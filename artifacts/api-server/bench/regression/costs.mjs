// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {readFileSync,statSync} from "node:fs";
import {storedRequests,matchInvoices,normalizedPrice} from "@workspace/lukas-core/usage/reconcile";

// Private offline inspection only. The caller must validate the original
// evidence/receipt signature separately. Never export the input rows here.
const path=process.argv[2];
if (!path || !statSync(path).isFile() || statSync(path).size>64*1024*1024)
  throw Error("Provide one local JSON file up to 64 MiB");
const {calls,invoices=[],rates=[],extras=[]}=JSON.parse(readFileSync(path,"utf8"));
if (![calls,invoices,rates,extras].every(Array.isArray)) throw Error("Expected arrays");
const priceByRoute=new Map(rates.map(r=>[r.route,r.perMillionMicros]));
if (priceByRoute.size !== rates.length) throw Error("Duplicate common-price route");
const requests=storedRequests(calls).map(row=>{
  const price=priceByRoute.get(row.route);
  return {...row, normalizedMicros:price&&row.usage ? normalizedPrice(row.usage,price) : null};
});
const {byTask,...summary}=matchInvoices([...requests,...extras],invoices);
console.log(JSON.stringify({...summary,taskCount:byTask.length},null,2));
