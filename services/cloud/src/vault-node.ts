// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Optional process behind the same HTTPS origin. It cannot issue sessions,
// start jobs, change plans or accept provider callbacks. Schema owned by server.ts.
import pg from "pg";
import express, {type ErrorRequestHandler} from "express";
import { rateLimit } from "express-rate-limit";
import { sessionAccount } from "./identity";
import { vaultRoutes } from "./vault";
import { objectStore } from "./vault-storage";
import { pricedVault } from "./vault-cost";
import { startVaultMaintenance } from "./vault-maintenance";
import { Declined } from "./chat";

const role=process.env.LUKAS_FILES_ROLE, connectionString=process.env.DATABASE_URL;
if (!connectionString || !pricedVault() || !["transfer","backup"].includes(role??""))
  throw Error("Set a dedicated vault role, profile and database connection");
const store=objectStore();
if (!store) throw Error("Missing primary store");
const pool=new pg.Pool({connectionString,max:10,options:"-c search_path=cloud"});
pool.on("error",()=>console.warn("Vault connection lost"));
if (!(await pool.query("SELECT since FROM vault_stock WHERE singleton")).rowCount) throw Error("Initialize primary first");
if (role==="backup") {
  const close=startVaultMaintenance(pool,true);
  const stop=async()=>{await close();await pool.end();};
  process.once("SIGTERM",stop);
  process.once("SIGINT",stop);
} else {
  if (process.env.LUKAS_FILES_TRANSFER!=="pair") throw Error("Transfer pair disabled");
  const app=express();
  app.disable("x-powered-by");
  app.set("trust proxy",1); // only the private ingress may reach this port
  app.use((_req,res,next)=>{
    res.set({"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
    next();
  });
  app.get("/healthz",async(_req,res)=>{await pool.query("SELECT 1");res.sendStatus(200);});
  app.use(rateLimit({windowMs:60000,limit:900,standardHeaders:false,legacyHeaders:false}));
  const users=new WeakMap<express.Request,string>();
  app.use(async(req,res,next)=>{
    if (!["GET","PUT"].includes(req.method) ||
        !/^\/api\/cloud\/vault\/[a-f0-9-]{36}\/\d{1,4}$/i.test(req.path)) {
      res.sendStatus(404);return;
    }
    const token=/^Bearer (\S{1,100})$/.exec(req.headers.authorization??"")?.[1];
    const account=await sessionAccount(pool,token);
    if (!account) {res.sendStatus(401);return;}
    users.set(req,account);
    next();
  });
  vaultRoutes(app,pool,{grants:new Map()},req=>users.get(req)!,store,true);
  const error:ErrorRequestHandler=(e,_req,res,_next)=>{
    res.sendStatus(e instanceof Declined?e.status:e?.type==="entity.too.large"?413:503);
  };
  app.use(error);
  const http=app.listen(Number(process.env.PORT??8080));
  const stop=()=>http.close(()=>void pool.end());
  process.once("SIGTERM",stop);
  process.once("SIGINT",stop);
}
