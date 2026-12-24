// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Only run on an empty, disposable Linux worker. Start a temporary loopback
// OpenSSH server with a fresh user key, no forwarding and no cloud credentials.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import { join } from "node:path";
import { isolate } from "./local-only.mjs";

const docker=process.argv.includes("--docker");
if(docker) {
  assert(process.env.GITHUB_ACTIONS==="true" && process.env.RUNNER_ENVIRONMENT==="github-hosted",
    "Docker integration needs a fresh hosted runner");
  assert(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT);
}
isolate();
const user=userInfo();
assert.notEqual(user.uid,0);
assert.match(user.username,/^[a-zA-Z0-9_-]+$/);
// StrictModes checks ancestors up to the home directory. Avoid shared /tmp.
const dir=await mkdtemp(join(user.homedir,".lukas-ssh-"));
let server;
let diagnostic="";
try {
  assert.match(dir,/^\/[\w./-]+$/);
  for(const name of ["host","client"])
    execFileSync("ssh-keygen",["-q","-t","ed25519","-N","","-f",join(dir,name)]);
  const probe=createServer().listen(0,"127.0.0.1");
  await once(probe,"listening");
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  await writeFile(join(dir,"config"),[
    "ListenAddress 127.0.0.1","Port "+port,"HostKey "+dir+"/host","PidFile "+dir+"/pid",
    "AuthorizedKeysFile "+dir+"/client.pub","AllowUsers "+user.username,
    "PasswordAuthentication no","KbdInteractiveAuthentication no","AuthenticationMethods publickey",
    "UsePAM no","DisableForwarding yes","PermitTTY no","PermitRootLogin no","PermitUserEnvironment no",
  ].join("\n")+"\n");
  server=spawn("/usr/sbin/sshd",["-D","-e","-f",join(dir,"config")],{stdio:["ignore","ignore","pipe"]});
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("Local sshd did not start")),5000);
    let output="";
    server.stderr.on("data",chunk=>{
      output+=chunk; diagnostic=output.slice(-450);
      if(output.includes("Server listening")) {clearTimeout(timer);resolve();}
    });
    server.once("exit",()=>{clearTimeout(timer);reject(Error(output.slice(-300)));});
    server.once("error",reject);
  });
  Object.assign(process.env,{VPS_SSH_HOST:"127.0.0.1",VPS_SSH_PORT:String(port),VPS_SSH_USER:user.username,
    VPS_SSH_KEY:await readFile(join(dir,"client"),"utf8"),LUKAS_EXECUTION_BACKEND:"ssh",
    LUKAS_DIRECT_SSH_COMMANDS:"true",NODE_ENV:"production",LUKAS_SANDBOX_IMAGE:"python:3.12-slim"});
  const {sshExec,executeCommand,executeOnHost,resetSandbox}=await import("../../src/lib/code-sandbox.ts");
  assert.deepEqual(await sshExec("printf received; printf diagnostic >&2; exit 7",5000),
    {stdout:"received",stderr:"diagnostic",code:7});
  assert.equal((await sshExec("cat",5000,"test input")).stdout,"test input");
  assert.match(await executeCommand(1,"printf ready",5),/ready[\s\S]*EXIT CODE: 0/);
  assert.match(await executeCommand(1,"sleep 3",1),/EXIT CODE: 124/);
  process.env.LUKAS_DIRECT_SSH_COMMANDS="false";
  await assert.rejects(executeCommand(1,"true"),/disabled/);
  await assert.rejects(executeOnHost("true"),/disabled/);
  console.log("PASS OpenSSH, stdin, stderr, exit, timeout, direct command restrictions");
  if(docker) {
    process.env.LUKAS_EXECUTION_BACKEND="docker";
    const ids=[randomInt(10000000,20000000),randomInt(20000000,30000000)];
    const inspect=(...args)=>execFileSync("docker",args,{encoding:"utf8"});
    assert.equal(inspect("ps","-aq","--filter","label=lukas-sandbox=1").trim(),"");
    try {
      await assert.rejects(executeOnHost("true"),/disabled/);
      assert.match(await executeCommand(ids[0],"printf marker > /work/fixture",10),/EXIT CODE: 0/);
      assert.match(await executeCommand(ids[0],"cat /work/fixture",10),/marker/);
      assert.match(await executeCommand(ids[1],"test ! -e /work/fixture && test ! -S /var/run/docker.sock",10),/EXIT CODE: 0/);
      for(const id of ids) {
        const [info]=JSON.parse(inspect("inspect","lukas-sandbox-"+id));
        const cfg=info.HostConfig;
        assert.equal(cfg.Privileged,false);
        assert.equal(info.Mounts.length,0);
        assert(cfg.CapDrop.includes("ALL"));
        assert(cfg.SecurityOpt.some(v=>v.startsWith("no-new-privileges")));
        assert.equal(cfg.Memory,2*1024**3);
        assert.equal(cfg.NanoCpus,1500000000);
        assert.equal(cfg.PidsLimit,512);
        assert.equal(cfg.NetworkMode,"lukas-sandbox");
        assert(!info.Config.Env.some(v=>/^(VPS_|LUKAS_|DATABASE_URL=)/.test(v)));
      }
      await resetSandbox(ids[0]);
      assert.match(await executeCommand(ids[0],"test ! -e /work/fixture",10),/EXIT CODE: 0/);
      console.log("PASS Docker over SSH, separate files, limits, capabilities, no mounts, reset");
    } finally {
      for(const id of ids) await resetSandbox(id);
    }
  }
} catch(error) {
  if(diagnostic) console.error(diagnostic);
  throw error;
} finally {
  if(server?.pid && server.exitCode===null && !server.signalCode) {
    const exit=once(server,"exit");
    server.kill();
    await exit;
  }
  await rm(dir,{recursive:true,force:true});
}
