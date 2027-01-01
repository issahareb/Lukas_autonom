// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Pool, PoolClient } from "pg";
import type { AppleStore } from "../apple-store";
import { inTransaction } from "../db";
import { Rejected, uuid } from "./rooms";

export function storeMode() {
  const mode=process.env.LUKAS_SKILL_STORE;
  return mode==="Production" || mode==="Sandbox" ? mode : "off";
}
export const productID=/^digital\.hareb\.lukas\.skill\.[A-Za-z0-9._-]{1,100}$/;

export async function receive(db:PoolClient, signed:unknown, bundle:string, person:string, store:AppleStore) {
  const tx=await store.verifySigned(signed).catch(()=>{throw new Rejected(400)});
  return applyVerified(db,tx,bundle,person);
}

async function applyVerified(db:PoolClient, tx:Record<string,any>, bundle:string, person?:string) {
  if(typeof tx.productId!=="string"||!productID.test(tx.productId)) return false;
  const mode=storeMode();
  const original=String(tx.originalTransactionId ?? "");
  if(mode==="off" || tx.environment!==mode || tx.bundleId!==bundle ||
    tx.type!=="Non-Consumable" || tx.inAppOwnershipType!=="PURCHASED" ||
    !/^\d{1,40}$/.test(original) || !Number.isSafeInteger(tx.signedDate)) throw new Rejected(403);
  const buyer=uuid(tx.appAccountToken);
  if(person && person!==buyer) throw new Rejected(403);
  const item=(await db.query("SELECT id,creator FROM desk_offers WHERE paid AND product=$1 FOR UPDATE",[tx.productId])).rows[0];
  if(!item||item.creator===buyer) throw new Rejected(409);
  const active=(await db.query("SELECT id FROM accounts WHERE id=$1",[buyer])).rows[0];
  if(!active) { if(person) throw new Rejected(403); return true; }
  // An old transaction replay cannot undo a later signed revocation.
  await db.query(`INSERT INTO desk_sales(environment,original,offer,buyer,signed_ms,revoked)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(environment,original) DO UPDATE SET
      signed_ms=EXCLUDED.signed_ms,revoked=EXCLUDED.revoked
    WHERE desk_sales.offer=EXCLUDED.offer AND desk_sales.buyer=EXCLUDED.buyer
      AND (desk_sales.signed_ms<EXCLUDED.signed_ms OR
           (desk_sales.signed_ms=EXCLUDED.signed_ms AND EXCLUDED.revoked))`,
    [mode,original,item.id,buyer,tx.signedDate,tx.revocationDate!=null]);
  const entitled=await db.query("SELECT FROM desk_sales WHERE environment=$1 AND offer=$2 AND buyer=$3 AND NOT revoked",[mode,item.id,buyer]);
  if(!entitled.rowCount) await db.query(`DELETE FROM learned_skills s USING desk_installs i
    WHERE i.offer=$1 AND i.person=$2 AND i.copy=s.id AND s.account_id=$2 AND s.imported`,[item.id,buyer]);
  return true;
}

// Only called with the verified transaction from AppleStore.notified.
export function skillNotice(pool:Pool, tx:Record<string,any>,bundle:string) {
  if(typeof tx.productId!=="string"||!productID.test(tx.productId)) return Promise.resolve(false);
  return inTransaction(pool,db=>applyVerified(db,tx,bundle));
}

// Only an authoritative net settlement import may call this, never the app.
// Use cumulative minor units per product and currency to prevent repeated rounding drift.
export function creatorPart(net:bigint) {
  // Every sale uses the same 95/5 split. Round the creator share symmetrically
  // so a reversal can undo the original cumulative amount exactly.
  const share = ((net < 0n ? -net : net) * 95n + 50n) / 100n;
  return net < 0n ? -share : share;
}
export async function bookNet(pool:Pool,reference:string,product:string,currency:string,net:bigint) {
  if(!reference.trim()||reference.length>180||!productID.test(product)||!/^[A-Z]{3}$/.test(currency)) throw new Rejected();
  return inTransaction(pool,async db=>{
    const row=(await db.query("SELECT id FROM desk_offers WHERE product=$1 AND paid FOR UPDATE",[product])).rows[0];
    if(!row) throw new Rejected(404);
    const prev=(await db.query("SELECT * FROM desk_revenue WHERE reference=$1",[reference])).rows[0];
    if(prev) {
      if(prev.offer!==row.id || prev.currency!==currency || BigInt(prev.net_minor)!==net) throw new Rejected(409);
      return prev;
    }
    const total=BigInt((await db.query("SELECT coalesce(sum(net_minor),0) n FROM desk_revenue WHERE offer=$1 AND currency=$2",[row.id,currency])).rows[0].n);
    const share=creatorPart(total+net)-creatorPart(total);
    return (await db.query(`INSERT INTO desk_revenue(reference,offer,currency,net_minor,creator_minor,platform_minor)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[reference,row.id,currency,String(net),String(share),String(net-share)])).rows[0];
  });
}
