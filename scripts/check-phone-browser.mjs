// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Local Chromium + Web Audio smoke test. No PSTN, Telnyx or model credentials.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const ui = await build({ stdin: { contents: `
  import { listenToCall } from "./artifacts/lukas-ui/src/lib/phone-listener";
  import { PhoneAudio } from "./artifacts/lukas-ui/src/lib/phone-audio";
  window.starts = []; window.output = [];
  document.querySelector("button").onclick = () => {
    const ctx = new AudioContext();
    const create = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => {
      const source = create();
      const start = source.start.bind(source);
      source.start = t => { window.starts.push(t); start(t); };
      return source;
    };
    const player = new PhoneAudio(ctx);
    window.stopTest = listenToCall(1, ctx, player, text => text, text => window.output.push(text), text => {
      window.output.push(text); window.stopTest();
    });
  };
`, resolveDir: process.cwd(), loader:"ts" }, bundle:true, write:false, define:{"import.meta.env.BASE_URL":'"/"'} });
const clockBundle = await build({entryPoints:["artifacts/api-server/src/lib/phone-rtp.ts"],write:false,format:"esm"});
const { PhoneRtpClock } = await import("data:text/javascript;base64,"+Buffer.from(clockBundle.outputFiles[0].contents).toString("base64"));
let attempts = 0;
const used = [];
const server = createServer((req,res)=>{
  if (req.url === "/api/lukas/telefon/anrufe/1/live-ticket" && req.method==="POST") {
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify({ticket:"test-"+(++attempts)}));
  } else if (req.url==="/") {
    res.setHeader("Content-Type","text/html");
    res.end("<button>Listen</button>");
  } else { res.writeHead(404); res.end(); }
});
const wss = new WebSocketServer({server,path:"/api/telefon/live-player"});
wss.on("connection",(ws,req)=>{
  used.push(new URL(req.url,"http://localhost").searchParams.get("ticket"));
  const clock = new PhoneRtpClock();
  const streamId = "test-audio";
  ws.send(JSON.stringify({type:"format",codec:"PCMU",streamId}));
  for (let i=0;i<5;i++) {
    for (const [j,track] of ["inbound","outbound"].entries()) {
      const chunk = 2*i+j+1;
      const timestamp = clock.milliseconds(track,((j?2500000000:0xffffff60)+160*i)>>>0,chunk,1000+i*20+j*3);
      ws.send(JSON.stringify({type:"audio",timestamp,streamId,chunk,track,payload:Buffer.alloc(160,255).toString("base64")}));
    }
  }
});
let browser;
try {
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port;
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  const page=await browser.newPage();
  await page.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
  await page.goto(origin);
  await page.addScriptTag({content:ui.outputFiles[0].text});
  await page.click("button");
  await page.waitForFunction(()=>window.starts.length===10);
  const starts=await page.evaluate(()=>window.starts);
  for (let i=0;i<10;i++) assert.ok(Math.abs(starts[i]-starts[0]-Math.floor(i/2)*0.020-(i%2)*0.003)<1e-6);
  await page.evaluate(()=>{window.dispatchEvent(new Event("pagehide"));window.dispatchEvent(new Event("pageshow"));});
  await page.waitForFunction(()=>window.starts.length===20);
  assert.deepEqual(used,["test-1","test-2"]);
  for(const client of wss.clients) client.terminate();
  await page.waitForFunction(()=>window.starts.length===30);
  assert.deepEqual(used,["test-1","test-2","test-3"]);
  await page.evaluate(()=>{window.stopTest();window.dispatchEvent(new Event("pageshow"));});
  await new Promise(resolve=>setTimeout(resolve,750));
  assert.equal(attempts,3);
  console.log("PASS Chromium",browser.version(),"30 scheduled buffers, independent offsets, wrap, restoration, disconnect and explicit stop");
} finally {
  await browser?.close();
  for (const client of wss.clients) client.terminate();
  wss.close();server.close();
}
