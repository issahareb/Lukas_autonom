// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { z } from "zod";
import type { Config } from "./config";
import type { Db } from "./db";

const share=z.number().min(0).max(1);
const inputs=z.array(z.discriminatedUnion("art",[
  z.strictObject({art:z.literal("klick"),x:share,y:share,doppelt:z.boolean().optional()}),
  z.strictObject({art:z.literal("scroll"),x:share,y:share,dx:z.number(),dy:z.number()}),
  z.strictObject({art:z.literal("taste"),taste:z.string().min(1).max(20)}),
  z.strictObject({art:z.literal("text"),text:z.string().min(1).max(5000)}),
  z.strictObject({art:z.literal("waehle"),index:z.number().int().min(0).max(300)}),
])).min(1).max(50);
const sitzung=z.string().regex(/^cloud-[a-f0-9-]{36}$/);
const stand=z.string().max(64).optional();
const size=z.number().min(200).max(4000).optional();
const shapes={
  watch:z.strictObject({sitzung,stand}),
  takeover:z.strictObject({sitzung,an:z.boolean(),breite:size,hoehe:size}),
  control:z.strictObject({sitzung,stand,eingaben:inputs}),
};

// Clients know the expiring card ID only. No raw proxy access, personal
// browser cookie, URL navigation, wallet input or model-generated event.
export async function viewer(db:Db, service:NonNullable<Config["formBrowser"]>, account:string,
    phase:keyof typeof shapes, body:unknown) {
  const request=shapes[phase].safeParse(body);
  if (!request.success) return;
  const {sitzung,...data}=request.data;
  const id=sitzung.slice(6);
  const target=(await db.query<{key:string}>(`SELECT k.browser_key AS key FROM cards k
    JOIN conversations c ON c.id=k.conversation_id JOIN accounts a ON c.account_id=a.id
    WHERE a.id=$1 AND c.lock_hash IS NULL AND a.stopped_at IS NULL AND k.id::text=$2
      AND k.allowed IS NULL AND k.browser_key IS NOT NULL AND k.card->>'grund'='browser-help'
      AND (k.card->>'bis')::timestamptz>clock_timestamp()`,[account,id])).rows[0];
  if (!target) return;
  const response=await fetch(service.origin+"/cloud/v1/live",{
    method:"POST",headers:{authorization:"Bearer "+service.token,"content-type":"application/json"},
    redirect:"error",signal:AbortSignal.timeout(25_000),body:JSON.stringify({...data,phase,key:target.key}),
  });
  if (!response.ok) return;
  const view=await response.json() as {ok:boolean;offen?:boolean;uebernommen?:boolean};
  if (phase==="takeover" && "an" in data && view.ok && view.offen) {
    await db.query(`UPDATE cards SET browser_state=CASE WHEN $3 THEN 'held' ELSE 'returned' END
      WHERE id::text=$1 AND browser_key=$2 AND allowed IS NULL AND ($3 OR browser_state='held')`,
      [id,target.key,data.an]);
  }
  return view;
}
