// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import type {Continuous,Machine,Order} from "./machines";
import {hold, type PlanName} from "./plans";
import {meter,quote} from "./computer";
import {computerReservation,recordMeter} from "./pool-meter";

// One funding window includes enough time to detect a missing worker. A local
// watchdog is independent of HTTP and cannot be refreshed by the sandbox user.
export const windowSeconds=120;
export const supervisor=String.raw`
import os,sys,signal,time,subprocess
path=sys.argv[1]
with open(path,'x') as stamp: pass
try:
 child=subprocess.Popen(['/bin/bash','-c',sys.argv[2]],start_new_session=True)
 def stop(*args):
    try: os.killpg(child.pid,signal.SIGKILL)
    except ProcessLookupError: pass
    child.wait()
    sys.exit(125)
 signal.signal(signal.SIGTERM,stop)
 signal.signal(signal.SIGHUP,stop)
 while child.poll() is None:
    if not os.path.exists(path) or time.time()-os.stat(path).st_mtime>100: stop()
    time.sleep(.25)
 sys.exit(child.returncode if child.returncode>=0 else 128-child.returncode)
finally:
 try: os.unlink(path)
 except FileNotFoundError: pass
`;

export async function follow(pool:pg.Pool,grants:ReadonlyMap<string,PlanName>,account:string,machine:Machine,
  order:Order,scope:Continuous,initial:string,lease:string,command:string,readMeter:string) {
  const identity=[account,scope.id,scope.holder];
  if(!/^[a-f0-9-]{36}$/i.test(scope.id)) throw Error("Invalid operation");
  const path="/run/lukas-"+scope.id.toLowerCase();
  const controller=new AbortController();
  const signal=AbortSignal.any([controller.signal,...(order.signal?[order.signal]:[])]);
  let reservation=initial,total=0,ended=false,renewal:Promise<void>|undefined;
  const save=async(session:string)=>{
    const row=await pool.query(`UPDATE project_runs SET shell=$4,machine=$5,work_lease=$6,bill=$7,heartbeat=now()
      WHERE account_id=$1 AND id=$2 AND holder=$3 AND phase='active'`,[...identity,session,machine.id,lease,reservation]);
    if(!row.rowCount) throw Error("Session ownership lost");
  };
  const measure=async()=>{
    const reading=await machine.run(readMeter,{seconds:10}).catch(()=>undefined);
    const sample=reading?.code===0&&!reading.late ? meter(reading.err) : undefined;
    const used=await recordMeter(pool,grants,account,machine.id,sample,reservation);
    total+=used;
    await pool.query(`WITH attributed AS (UPDATE project_runs SET units=units+$4 WHERE account_id=$1 AND id=$2 AND holder=$3 RETURNING task)
      UPDATE project_tasks SET computer_units=computer_units+$4 WHERE account_id=$1 AND id=(SELECT task FROM attributed)`,[...identity,used]);
    return !!sample;
  };
  async function renew(){
    if(signal.aborted||ended) return;
    const active=await pool.query(`UPDATE project_runs r SET heartbeat=now() FROM accounts a
      WHERE r.account_id=$1 AND r.id=$2 AND r.holder=$3 AND r.phase='active'
      AND a.id=r.account_id AND a.stopped_at IS NULL AND a.guest_left IS NULL RETURNING r.id`,identity);
    if(!active.rowCount) throw Error("Revoked");
    const next=await hold(pool,account,grants,scope.freeDailyUsd,{
      attemptKey:"project:"+scope.id+":after:"+reservation,requiresComputer:true,model:"computer",
      micros:computerReservation(windowSeconds),pot:"strong",background:scope.background,onComputerLimit:()=>{}
    });
    if(!next?.id) {
      if(!ended) await pool.query("UPDATE project_runs SET exhausted=true WHERE account_id=$1 AND id=$2 AND holder=$3",identity);
      throw Error("Insufficient quota");
    }
    if(ended||signal.aborted){await next.settle(0);return;}
    try{if(!await measure())throw Error("Meter unavailable");}
    catch(error){await next.settle(0);throw error;}
    reservation=next.id;
    const moved=await pool.query(`UPDATE project_runs SET bill=$4 WHERE account_id=$1 AND id=$2 AND holder=$3 AND phase='active'`,[...identity,reservation]);
    if(!moved.rowCount) throw Error("Ownership changed");
    const work=await pool.query("UPDATE computer_work SET expires_at=now()+interval '4 minutes' WHERE account_id=$1 AND id=$2 AND machine=$3",[account,lease,machine.id]);
    const ide=await pool.query("UPDATE ide_runs SET until_at=now()+interval '4 minutes' WHERE account_id=$1 AND request_id=$2 AND NOT cancelled",[account,scope.id]);
    if(!work.rowCount||!ide.rowCount) throw Error("Computer not active");
    if(ended) return;
    signal.throwIfAborted();
    const refreshed=await machine.run("test -f "+path+" && touch -c "+path,{seconds:8,signal});
    if(refreshed.code!==0) throw Error("Watchdog expired");
  }
  const stop=()=>{void machine.run("rm -f -- "+path,{seconds:8}).catch(()=>{});};
  signal.addEventListener("abort",stop,{once:true});
  const beat=()=>{if(!renewal&&!ended) renewal=renew().catch(()=>controller.abort()).finally(()=>{renewal=undefined;});};
  const timer=setInterval(beat,45000);
  try {
    const running=machine.run("python3 -I -c "+quote(supervisor)+" "+path+" "+quote(command),
      {...order,signal,continuous:{...scope,onSession:save}});
    if(scope.attach) beat();
    const ran=await running.catch(async error=>{
      ended=true;
      await renewal;
      // Preserve the full hold until reconciliation if the provider lost the receipt.
      await recordMeter(pool,grants,account,machine.id,undefined,reservation).catch(()=>{});
      throw error;
    });
    ended=true;
    await renewal;
    if(!await measure() || signal.aborted || ran.code===125) throw Error("Inspect partial work before continuing");
    return {...ran,micros:total};
  } finally { ended=true; clearInterval(timer); signal.removeEventListener("abort",stop); await renewal; }
}
