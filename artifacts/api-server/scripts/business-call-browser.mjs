// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { signedProvider } from "./business-call-cases.mjs";
import { chromium } from "playwright";
import { build } from "esbuild";
import { once } from "node:events";
import { resolve } from "node:path";
import { WebSocket } from "ws";
import assert from "node:assert/strict";

// The webhook signature is exercised by check-telnyx.mjs. Here we inject synthetic
// provider events into the real socket and measure the browser's Web Audio output.
export async function checkPrivatePlayback(m, base) {
  const ui = await build({
    stdin:{ contents: `
      import { createRoot } from "react-dom/client";
      import { BusinessCall } from "@/components/business-call";
      window.buffers = [];
      window.truncated = 0;
      const createGain = AudioContext.prototype.createGain;
      AudioContext.prototype.createGain = function() {
        window.audioContext = this;
        const gain = createGain.call(this);
        const meter = this.createAnalyser();
        gain.connect(meter);
        const samples = new Float32Array(meter.fftSize);
        window.signal = () => {
          meter.getFloatTimeDomainData(samples);
          return Math.max(...samples) - Math.min(...samples);
        };
        return gain;
      };
      const stop = AudioBufferSourceNode.prototype.stop;
      AudioBufferSourceNode.prototype.stop = function(...args) {
        if (this.context.currentTime + 0.01 < this.expectedEnd) window.truncated++;
        return stop.apply(this,args);
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(...args) {
        this.expectedEnd = args[0] + this.buffer.duration;
        window.buffers.push([args[0], this.buffer.sampleRate, this.buffer.length, this.buffer.getChannelData(0)[0]]);
        return start.apply(this,args);
      };
      localStorage.setItem("lukas_token","test-owner");
      createRoot(document.querySelector("main")).render(<BusinessCall />);
    `, loader:"tsx", resolveDir:process.cwd() },
    define:{ "import.meta.env.BASE_URL":'"/"', "process.env.NODE_ENV":'"production"' },
    alias:{ "@":resolve("../lukas-ui/src") }, loader:{ ".css":"empty" }, jsx:"automatic", bundle:true, write:false,
  });
  const saved = { ...process.env };
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH, headless:true });
  let provider;
  try {
    Object.assign(process.env, { LUKAS_BUSINESS_CALL:"true", LUKAS_TELEFON_ANBIETER:"telnyx", TELNYX_NUMMER:"+492010000000",
      TELNYX_PUBLIC_KEY:"fixture", TELNYX_APP_ID:"fixture", OPENAI_WEBHOOK_SECRET:"fixture", RAILWAY_REPLICA_COUNT:"1" });
    const headersFor = signedProvider();
    const page = await browser.newPage({ locale:"de-DE", viewport:{ width:390, height:844 } });
    page.setDefaultTimeout(12000);
    await page.route("**/*",route => {
      const url = route.request().url();
      if (url === base + "/") return route.fulfill({ contentType:"text/html", body:"<main></main>" });
      if (url === base + "/api/lukas/telefon/business-call" || url === base + "/api/lukas/telefon/business-call/replay") return route.continue();
      return route.abort();
    });
    await page.goto(base);
    await page.addScriptTag({ content:ui.outputFiles[0].text });
    const posts = [];
    page.on("request", r => { if (r.method()==="POST") posts.push(r.url()); });
    await page.getByText("Live-Ton testen (ohne Anruf)").click();
    await page.waitForFunction(()=>window.signal?.()>0.05);
    await page.getByText(/Tontest beendet/).waitFor();
    assert.equal(posts.length,0);
    await page.evaluate(()=>{window.buffers=[];});
    await page.getByText("Einmalig 90 Sekunden auf Anruf warten").click();
    await page.getByText(/Bereit für 90 Sekunden/).waitFor();
    await page.evaluate(()=>window.audioContext.suspend());
    await page.getByText("Live-Ton fortsetzen",{exact:true}).click();
    await page.waitForFunction(()=>window.audioContext.state === "running");
    const xml = m.claimBusinessCall("browser-fixture");
    const path = xml.match(/url="wss:\/\/lukas.example.test(\/api\/telefon\/business-audio\?ticket=[a-f0-9]{64})"/)[1];
    provider = new WebSocket(base.replace("http:", "ws:") + path, { headers: headersFor(path) });
    await once(provider,"open");
    provider.send(JSON.stringify({ event:"start", stream_id:"private-source", start:{ call_control_id:"browser-fixture",
      media_format:{ encoding:"PCMU", sample_rate:8000, channels:1 } } }));
    for (let i=0;i<40;i++) provider.send(JSON.stringify({ event:"media", stream_id:"private-source", media:{
      track:"inbound", chunk:String(i+1), timestamp:String((0xffffff60+i*160)>>>0), payload:Buffer.from(Array.from({length:160},(_,j)=>j%16<8?0x80:0)).toString("base64"),
    } }));
    provider.send('{"event":"stop"}');
    await page.getByText(/Audiosignal empfangen/).waitFor();
    await page.waitForFunction(()=>window.signal()>0.5);
    await page.waitForFunction(()=>window.buffers.length===40);
    assert.deepEqual(posts,[base + "/api/lukas/telefon/business-call"]);
    const frames = await page.evaluate(()=>window.buffers);
    for(const [i,[at,rate,length,value]] of frames.entries()) {
      assert.equal(rate,8000); assert.equal(length,160); assert.equal(value,32124/32768);
      assert.ok(Math.abs(at - frames[0][0] - i*0.02)<1e-6);
    }
    await page.getByText("Privater Anruf beendet.").waitFor();
    assert.equal(await page.evaluate(()=>window.truncated),0,"the end event must not cut off queued speech");
    await page.getByText("Ansage speichern").click();
    await page.getByText(/Bereit für 90 Sekunden/).waitFor();
    assert.equal(await page.getByText("Einmalig 90 Sekunden auf Anruf warten").count(),0);
    assert.equal(await page.getByText("Privater Anruf beendet.").count(),0);
    await page.goto(base + "/");
    const recorded = m.claimBusinessCall("app-switch");
    const address = recorded.match(/url="wss:\/\/lukas.example.test(\/api\/telefon\/business-audio\?ticket=[a-f0-9]{64})"/)[1];
    provider = new WebSocket(base.replace("http:", "ws:") + address, { headers: headersFor(address) });
    await once(provider,"open");
    provider.send(JSON.stringify({ event:"start", stream_id:"second", start:{ call_control_id:"app-switch",
      media_format:{ encoding:"PCMU", sample_rate:8000, channels:1 } } }));
    for (let i=0;i<50;i++) provider.send(JSON.stringify({ event:"media", stream_id:"second", media:{
      track:"inbound", chunk:String(i+1), timestamp:String(1000+i*160),
      payload:Buffer.from(Array.from({length:160},(_,j)=>j%16<8?0xa0:0x20)).toString("base64"),
    } }));
    const ended = once(provider,"close");
    provider.send('{"event":"stop"}');
    await ended;
    await page.addScriptTag({ content:ui.outputFiles[0].text });
    await page.getByText(/Ansage bereit/).waitFor();
    assert.equal(await page.getByText("Einmalig 90 Sekunden auf Anruf warten").count(),0);
    await page.waitForFunction(()=>document.querySelector("audio")?.duration===1);
    const samples = await page.evaluate(async () => {
      const bytes = await (await fetch(document.querySelector("audio").src)).arrayBuffer();
      const pcm = new Int16Array(bytes, 44);
      return [pcm.length, Math.min(...pcm), Math.max(...pcm)];
    });
    assert.deepEqual(samples,[8000,-7932,7932]);
    await page.evaluate(()=>document.querySelector("audio").play());
    await page.waitForFunction(()=>document.querySelector("audio").currentTime>0.15);
    await page.getByText("Stoppen und löschen").click();
    await page.getByText(/Aufnahme gelöscht/).waitFor();
    assert.equal(await page.locator("audio").count(),0);
    assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage)),[]);
    assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),["lukas_token"]);
    console.log("PASS private replay after full navigation, one second of synthetic G.711 decoded by native audio player and deleted");
    console.log("PASS Chromium",browser.version(),"private dashboard, owner POST, inbound WebSocket, 40 decoded Web Audio buffers, wrap, end");
  } finally {
    provider?.terminate();
    m.stopBusinessCall();
    await browser.close();
    for(const key of Object.keys(process.env)) if(!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
}
