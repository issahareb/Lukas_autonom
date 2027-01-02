// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
import {inTransaction} from "./db";

export function githubLink(pool:pg.Pool,account:string,secret?:Buffer,client=process.env.LUKAS_GITHUB_APP_CLIENT_ID,request=fetch){
  const aad=Buffer.from("project-github:"+account+":"+client);
  function seal(data:object){
    const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",secret!,iv).setAAD(aad);
    const body=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString("base64");
  }
  function open(value:string){
    const bytes=Buffer.from(value,"base64"),dec=createDecipheriv("aes-256-gcm",secret!,bytes.subarray(0,12)).setAAD(aad);
    dec.setAuthTag(bytes.subarray(12,28));
    return JSON.parse(Buffer.concat([dec.update(bytes.subarray(28)),dec.final()]).toString());
  }
  async function send(path:string,params:Record<string,string>){
    const response=await request("https://github.com/login/"+path,{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
      headers:{Accept:"application/json"},body:new URLSearchParams({client_id:client!,...params})});
    if(!response.ok)throw Error("GitHub unavailable");
    return await response.json() as {access_token?:string;refresh_token?:string;expires_in?:number;device_code?:string;user_code?:string;interval?:number;error?:string};
  }
  return async(action:"connect"|"finish"|"disconnect"|"token")=>{
    if(action==="disconnect"){await pool.query("DELETE FROM project_github WHERE account_id=$1",[account]);return "";}
    if(!secret||!client){if(action==="token")return "";throw Error("GitHub App not configured");}
    return inTransaction(pool,async db=>{
      const {rows:[row]}=await db.query("SELECT *,poll_after<=now() AS due FROM project_github WHERE account_id=$1 FOR UPDATE",[account]);
      if(action==="connect"){
        const start=await send("device/code",{});
        if(!start.device_code||!start.user_code||!start.expires_in)throw Error("Enable GitHub device flow");
        const interval=Math.max(start.interval??5,5);
        await db.query(`INSERT INTO project_github(account_id,pending,code,until_at,poll_after)
          VALUES($1,$2,$3,now()+make_interval(secs=>$4),now()+make_interval(secs=>$5))
          ON CONFLICT(account_id) DO UPDATE SET pending=excluded.pending,code=excluded.code,until_at=excluded.until_at,poll_after=excluded.poll_after`,
          [account,seal({device:start.device_code,interval}),start.user_code,start.expires_in,interval]);
        return "";
      }
      let params:Record<string,string>;
      if(action==="finish"){
        if(!row?.pending||row.until_at<=new Date()||!row.due)throw Error("No active authorization");
        const pending=open(row.pending);
        params={grant_type:"urn:ietf:params:oauth:grant-type:device_code",device_code:pending.device};
      }else{
        if(!row?.sealed)return "";
        const data=open(row.sealed);
        if(!data.expiry || data.expiry>Date.now()+60000)return String(data.access);
        if(!data.refresh)throw Error("Reconnect GitHub");
        params={grant_type:"refresh_token",refresh_token:data.refresh};
      }
      const result=await send("oauth/access_token",params);
      if(action==="finish" && ["authorization_pending","slow_down"].includes(result.error??"")){
        const pending=open(row.pending);
        if(result.error==="slow_down")pending.interval+=5;
        await db.query("UPDATE project_github SET poll_after=now()+make_interval(secs=>$2),pending=$3 WHERE account_id=$1",[account,pending.interval,seal(pending)]);
        return "";
      }
      if(!result.access_token)throw Error("Reconnect GitHub");
      const data=seal({access:result.access_token,refresh:result.refresh_token,expiry:result.expires_in?Date.now()+result.expires_in*1000:0});
      await db.query("UPDATE project_github SET sealed=$2,pending=NULL,code=NULL WHERE account_id=$1",[account,data]);
      return action==="token"?result.access_token:"";
    });
  };
}
