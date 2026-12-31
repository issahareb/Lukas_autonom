// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
const secret=(name:string)=>readFileSync("/run/secrets/"+name,"utf8").trim();
if(process.env.DATABASE_URL || process.env.LUKAS_TRESOR_SCHLUESSEL || process.env.LUKAS_API_TOKEN)
  throw Error("Unexpected host credential");
const key=secret("wallet_key"), password=secret("wallet_password"), browser=secret("wallet_browser_token");
if(!/^[a-f0-9]{64}$/.test(key) || !/^[a-zA-Z0-9]{32,128}$/.test(password) || browser.length<32 ||
   new Set([key,password,browser]).size!==3 || !process.env.LUKAS_WALLET_TENANT) throw Error("Invalid isolated wallet configuration");
const endpoint=new URL(process.env.WALLET_BROWSER_ORIGIN!);
if(endpoint.protocol!=="https:" || endpoint.href!==endpoint.origin+"/") throw Error("Private HTTPS browser origin required");
// Reuse existing vault and wallet logic only after installing the worker's own environment.
delete process.env.LUKAS_SENSITIVE_PROFILE;
Object.assign(process.env,{LUKAS_MODULES:"wallet,browser",LUKAS_TRESOR_SCHLUESSEL:key,
  DATABASE_URL:"postgresql://wallet_runtime:"+password+"@wallet-db/wallet",
  LUKAS_BROWSER_URL:endpoint.origin,LUKAS_BROWSER_TOKEN:browser});
await import("./worker.ts");
