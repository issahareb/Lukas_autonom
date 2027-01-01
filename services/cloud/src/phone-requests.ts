// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import type { Db } from "./db";

// Manual requests only. No provider, outbound message, account charge or provisioning hook.
export const phoneSchema = `
CREATE TABLE IF NOT EXISTS phone_requests(
  account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE,
  country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'),
  area text NOT NULL CHECK(area ~ '^[0-9]{0,8}$'),
  status text NOT NULL CHECK(status IN ('pending','assigned','declined','cancelled')),
  number text UNIQUE CHECK(number ~ '^[+][1-9][0-9]{6,14}$'),
  submitted timestamptz NOT NULL DEFAULT now(),
  changed timestamptz NOT NULL DEFAULT now(),
  CHECK((status='assigned')=(number IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS phone_pending ON phone_requests(submitted,id) WHERE status='pending';`;

const fields = "id,country,area,status,number,submitted,changed";
export function validId(id:unknown):id is string {
  return typeof id==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
}
export function application(value:unknown){
  if(!value || typeof value!=="object" || Object.keys(value).some(k=>!["country","area"].includes(k))) return;
  const {country,area} = value as Record<string,unknown>;
  if(typeof country!=="string" || !/^[A-Z]{2}$/.test(country) || typeof area!=="string" || !/^[0-9]{0,8}$/.test(area)) return;
  return {country,area};
}
export function decision(value:unknown){
  if(!value || typeof value!=="object") return;
  const {status, number, verified} = value as Record<string,unknown>;
  if(status==="declined" && Object.keys(value).length===1) return {status,number:null};
  if(status==="assigned" && verified===true && typeof number==="string" && /^\+[1-9][0-9]{6,14}$/.test(number)
     && Object.keys(value).length===3) return {status,number};
  return undefined;
}

export class PhoneRequests {
  constructor(private readonly db:Db){}
  async current(account:string){
    return (await this.db.query("SELECT "+fields+" FROM phone_requests WHERE account_id=$1",[account])).rows[0] ?? null;
  }
  async submit(account:string,input:NonNullable<ReturnType<typeof application>>){
    const row=await this.db.query(`INSERT INTO phone_requests(account_id,id,country,area,status)
      SELECT $1::uuid,$2,$3,$4,'pending' WHERE EXISTS (
        SELECT 1 FROM accounts a JOIN identities i ON i.account_id=a.id
        WHERE a.id=$1 AND a.guest_left IS NULL AND a.stopped_at IS NULL)
      ON CONFLICT(account_id) DO UPDATE SET id=excluded.id,country=excluded.country,area=excluded.area,
        status='pending',submitted=now(),changed=now()
      WHERE phone_requests.status IN ('cancelled','declined') RETURNING `+fields,
      [account,randomUUID(),input.country,input.area]);
    return row.rows[0];
  }
  async cancel(account:string,id:string){
    return (await this.db.query(`UPDATE phone_requests SET status='cancelled',changed=now()
      WHERE account_id=$1 AND id=$2 AND status='pending' RETURNING `+fields,[account,id])).rows[0];
  }
  async queue(){
    return (await this.db.query(`SELECT ${fields},account_id AS account FROM phone_requests
      WHERE status='pending' ORDER BY submitted,id LIMIT 100`)).rows;
  }
  async resolve(id:string,outcome:NonNullable<ReturnType<typeof decision>>){
    try{
      return (await this.db.query(`UPDATE phone_requests SET status=$2,number=$3,changed=now()
        WHERE id=$1 AND status='pending' AND ($2='declined' OR EXISTS (
          SELECT 1 FROM accounts a WHERE a.id=phone_requests.account_id AND a.stopped_at IS NULL))
        RETURNING `+fields,[id,outcome.status,outcome.number])).rows[0];
    }catch(error){
      if((error as {code?:string})?.code==="23505") return;
      throw error;
    }
  }
}
