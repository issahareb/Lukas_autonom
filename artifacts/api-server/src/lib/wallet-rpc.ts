// SPDX-License-Identifier: AGPL-3.0-only
import { request } from "node:http";
import { WALLET_TENANT } from "./wallet-scope";

export type WalletGrant = {id:number; until:number; version:string; plan:string};
export type WalletCommand =
  | {op:"stamp"}
  | {op:"tool"; input:Record<string,unknown>; conversation?:number; telephone:boolean; grant?:WalletGrant}
  | {op:"operate"; input:Record<string,unknown>; grant?:WalletGrant};

// Only the API has the client mount. Never accept addresses or headers from tool arguments.
export async function walletRpc(command:WalletCommand, signal?:AbortSignal):Promise<string> {
  const body = JSON.stringify({ ...command, tenant: WALLET_TENANT });
  if (Buffer.byteLength(body)>131072) throw Error("Wallet request too large");
  const deadline = AbortSignal.timeout(command.op==="operate" ? 185000 : 10000);
  return new Promise((resolve,reject)=>{
    const failed = () => reject(new Error("Isolated wallet unavailable"));
    const req = request({socketPath:"/run/wallet-api/broker.sock", method:"POST", path:"/v1", agent:false,
      signal: signal ? AbortSignal.any([signal,deadline]) : deadline,
      headers:{"Content-Type":"application/json","Content-Length":Buffer.byteLength(body)}},res=>{
      const chunks:Buffer[]=[];
      let bytes=0;
      res.on("error",failed);
      res.on("data",(chunk:Buffer)=>{
        if ((bytes+=chunk.length)>262144) { res.destroy(); failed(); return; }
        chunks.push(chunk);
      });
      res.on("end",()=>{
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if(res.statusCode!==200 || typeof value?.result!=="string" ||
             (command.op==="stamp" && !/^[a-f0-9]{64}$/.test(value.result))) return failed();
          resolve(value.result);
        } catch { failed(); }
      });
    });
    req.on("error",failed);
    req.end(body);
  });
}
