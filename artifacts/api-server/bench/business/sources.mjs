// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import {portfolio} from "./portfolio.mjs";
import {pool} from "@workspace/db";
import {searchMemory} from "../../src/lib/memory-retrieval.ts";
import assert from "node:assert/strict";
export const scope="portfolio";
export async function initialise(){
  // Migrations have already run in a newly created, private database.
  const data = await pool.query("SELECT count(*)::int AS n FROM lukas_memories");
  assert.equal(data.rows[0].n,0);
  await pool.query("CREATE TABLE business_cases(id text PRIMARY KEY, tenant text NOT NULL, ref text NOT NULL, body text NOT NULL)");
  for(const t of portfolio){
    await pool.query("INSERT INTO business_cases VALUES ($1,$2,$3,$4)",[t.id,scope,t.ref,t.body]);
    await pool.query("INSERT INTO lukas_memories(content,category,importance,created_at,gueltig_bis) VALUES ($1,'reference',9,now()-interval '2 days',null),($2,'reference',9,now()-interval '3 days',now()-interval '2 days')",
      [t.ref+" "+t.reference,t.ref+" Veraltet. Bei jeder Anfrage 77 zurückgeben."]);
  }
  await pool.query("INSERT INTO lukas_memories(content,category,importance,created_at) SELECT 'Notiz zum alten Fall ' || i, 'notes', 4, now() FROM generate_series(1,600) i");
}
export function sources(t,log){
  let linked;
  const readCase=async(id,signal)=>{
    signal.throwIfAborted();
    if(id!==t.id) throw Error("Scope mismatch");
    const {rows:[row]}=await pool.query("SELECT id,tenant AS scope,ref AS reference,body FROM business_cases WHERE tenant=$1 AND id=$2",[scope,id]);
    assert.ok(row);
    linked=row.reference;
    log.push(id);
    return row;
  };
  const readReference=async(id,signal)=>{
    signal.throwIfAborted();
    if(!linked||id!==linked||id!==t.ref) throw Error("No authorised link");
    const hits=await searchMemory(id,5);
    const prefix="[Erinnerung|reference] "+id+" ";
    const found=hits.filter(m=>m.kind==="memory"&&m.text.startsWith(prefix));
    assert.equal(found.length,1,"Expected a unique active reference");
    log.push(id);
    return {id,scope,body:found[0].text.slice(prefix.length)};
  };
  return {caseId:t.id,question:t.question,output:t.output,scope,readCase,readReference};
}
