// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run from the repository root with node scripts/check-phone-mutations.mjs.
// Fault injection on disposable copies only. A crash or timeout is not a kill.
import { readFileSync, writeFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { checkPhoneTiming } from "../artifacts/api-server/scripts/phone-rtp-cases.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const dir = mkdtempSync(join(root, ".phone-mutations-"));
const read = file => readFileSync(file, "utf8");
const outcomes = [];
function mutate(source, before, after) {
  if (!source.includes(before)) throw Error("No mutation site: " + before);
  return source.replace(before, after);
}
function report(file, fault, status) {
  outcomes.push(status);
  console.log(status, file, fault);
  if (status !== "killed") process.exitCode = 1;
}

const logic = {
  "phone-rtp.ts": [
    ["value <= maximum","value < maximum"], ["value >= 0","value > 0"],
    ["Number.isSafeInteger(value)","Number.isFinite(value)"], ["^\\d+$","\\d+"],
    ["delta / 8","delta / 1"], ["delta / 8","delta / 48"],
    ["ticks - previous.ticks","previous.ticks - ticks"], ["| 0;", ">>> 0;"],
    ["(ticks - previous.ticks) | 0","ticks - previous.ticks"],
    ["chunk <= previous.chunk","chunk < previous.chunk"],
    ["Math.abs(ms - arrival)", "(ms - arrival)"], ["> 1000",">= 1000"],
    ["this.anchors[track] =","this.anchors.inbound ="],
  ],
  "ai/phone-conversation.ts": [
    ["(?:das|dies)","das"], ["|nicht zu erreichen",""], ["ihre verbindung","unused"],
    ["if (/\\b(?:zum beispiel", "if (false && /\\b(?:zum beispiel"],
    ["!this.detectMailbox || ",""], [">= 60000","> 60000"], ["> 5000",">= 5000"],
    ['role === "user"','role !== "user"'], ['this.end("mailbox")','this.end("verabschiedet")'],
    ["if (this.done) return;",""], ["this.incoming + delta","delta"],
  ],
};
const browser = {
  "components/business-replay.tsx": [
    ['cache: "no-store"', 'cache: "default"'],
    ['"X-Replay-Key": key', '"X-Replay-Key": "wrong"'],
    ['URL.revokeObjectURL(blob);',''],
    ['ttl > 300000','ttl > 600000'],
    ['window.setTimeout(check, 2500)', 'window.setTimeout(check, 5000)'],
    ['sessionStorage.removeItem(slot);',''],
    ['deadline = started + ttl;', 'deadline = started + ttl + 1;'],
  ],
  "components/business-call.tsx": [
    ['cache: "no-store"', 'cache: "default"'],
    ['Authorization: "Bearer " + token', 'Authorization: token'],
    ["player.play(event)", "false"],
    ["if (queued > 650)", "if (false)"], ["tail + 80", "0"],
    ["onRecording={onRecording}", "onRecording={undefined}"], ["player.format(event.codec, event.streamId);", ""],
    ['if (control.signal.aborted) return;', 'if (false) return;'],
    ['if (player) player.close();', 'if (player) void 0;'],
    ['if (control.signal.aborted) return;\n              if (receivedSamples', 'if (receivedSamples'],
    ['release();', ''],
  ],
  "lib/phone-listener.ts": [
    ["attempt?.abort();",""], ["player.reset();",""], ["retries >= 3","retries > 3"],
    ["500 * 2","250 * 2"], ["retries = 0;\n              status","retries = 2;\n              status"],
    ["setTimeout(retry, 10000)","setTimeout(retry, 12000)"],
    ["if (!received)","if (true)"], ["response.status >= 500","response.status >= 400"],
    ["url.searchParams.set(\"ticket\", result.ticket)", "url.searchParams.set(\"ticket\", \"ticket-1\")"],
    ["event.code === 1008","event.code !== 1008"], ["if (document.hidden) hide();","if (false) hide();"],
    ["else if (paused)", "else if (!paused)"], ["socket.close();",""],
    ["if (signal.aborted) return;",""], ["if (player.play(data))", "if (!player.play(data))"],
    ['data.type === "end"', 'data.type === "unknown"'],
    ['context.state !== "running"', 'context.state === "running"'],
    ['if (!paused && attempt &&', 'if (paused && attempt &&'],
  ],
  "lib/phone-audio.ts": [
    ["this.seen.clear();",""], ["this.clear();\n    this.streamId","this.streamId"],
    ["this.base + frame.timestamp / 1000","this.base + frame.timestamp / 8000"],
    ["if (this.seen.has(key))", "if (false)"],
  ],
  "components/call-monitor.tsx": [
    ["session.current.id !== id", "false"], ["!activeValue || !consent ||", "!activeValue ||"],
    ["current?.cancel();",""], ["!activeValue || !consent ||","!consent ||"],
  ],
};
try {
  const lib = join(root, "artifacts/api-server/src/lib");
  let serial = 0;
  async function check(file, old, replacement) {
    const source = Object.keys(logic).map(key => {
      const code = read(join(lib,key));
      return key === file ? mutate(code,old,replacement) : code;
    }).join("\n");
    const result = await build({stdin:{contents:source,loader:"ts"},format:"esm",platform:"node",write:false});
    const mod = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64") + "#" + serial++);
    try { checkPhoneTiming(mod); }
    catch (error) {
      if (!file || error.code !== "ERR_ASSERTION") throw error;
      return report(file, old+" → "+replacement, "killed");
    }
    if (file) report(file, old+" → "+replacement, "survived");
  }
  await check();
  for (const [file, cases] of Object.entries(logic)) for (const fault of cases) await check(file,...fault);

  const api = join(dir, "api");
  cpSync(join(root, "artifacts/api-server/src"),join(api, "src"),{recursive:true});
  for (const script of ["check-call-monitor.mjs","phone-monitor-cases.mjs","phone-rtp-cases.mjs","business-call-cases.mjs"]) {
    cpSync(join(root, "artifacts/api-server/scripts",script),join(api,script));
  }
  const receiver = join(api,"src/lib/call-monitor.ts");
  const receiverCode = read(receiver);
  const integration = () => spawnSync(process.execPath, ["check-call-monitor.mjs"], {
    cwd:api,encoding:"utf8",timeout:40000,
  });
  const control = integration();
  if (control.status !== 0) throw Error("Server baseline failed: "+control.stderr.slice(-1000));
  for (const [before,after] of [
    ["0xffff_ffff","43200000"], ["timestamp === null","timestamp === -1"],
    ["chunk === null","chunk === -1"], ["frame.timestamp = clock.milliseconds","clock.milliseconds"],
    ["!call.mithoerenZustimmung ||","false ||"], ["browserTickets.delete(ticket)","void 0"],
    ["contact.mithoerenBestaetigtAm?.getTime() !== call.mithoerenBestaetigtAm.getTime()","false"],
    ["writableLength > 65536","writableLength > 100000"],
  ]) {
    writeFileSync(receiver, mutate(receiverCode,before,after));
    const result = integration();
    const status = result.status === 0 ? "survived" : result.status === 1 && /AssertionError/.test(result.stderr) ? "killed" : "inconclusive";
    report("call-monitor.ts",before+" → "+after,status);
  }
  writeFileSync(receiver, receiverCode);
  const business = join(api,"src/lib/business-call.ts");
  const businessCode = read(business);
  for (const [before,after] of [
    ['=== "true"', '!== "false"'],
    ['=== 1 && isTelnyx()', '>= 1 && isTelnyx()'],
    ['!sameToken(req.get("authorization")', 'false && !sameToken(req.get("authorization")'],
    ["if (current) return void res.sendStatus(409)", "if (false) return void res.sendStatus(409)"],
    ['if (used.has(digest))', 'if (false)'],
    ['slot.ticket = undefined;', ''],
    ['!sameToken(key, replay.key)', 'false'],
    ['Date.now() >= replay.expires', 'Date.now() > replay.expires'],
    ['Date.now() + 300000', 'Date.now() + 30000'],
    ['setTimeout(erase, 300000)', 'setTimeout(erase, 300001)'],
    ['if (save && replay)', 'if (false)'],
    ['return slot.recording.frames.add(frame.chunk, frame.payload);','return;'],
    ["if (!telnyxSignature(", "if (false && !telnyxSignature("],
    ['track="inbound_track"', 'track="both_tracks"'],
    ['!== slot.sid', '=== null'],
    ['frame?.track !== "inbound"', 'frame?.track === "inbound"'],
    ['{ ...frame, streamId: "private" }', '{ ...frame }'],
    ['writableLength > 65536', 'writableLength > 99999'],
    ['slot.provider?.close();', 'slot.provider?.terminate?.();'],
  ]) {
    writeFileSync(business, mutate(businessCode,before,after));
    const result = integration();
    const status = result.status === 0 ? "survived" : result.status === 1 && /AssertionError/.test(result.stderr) ? "killed" : "inconclusive";
    report("business-call.ts",before+" → "+after,status);
  }
  writeFileSync(business, businessCode);
  const wave = join(api,"src/lib/business-wave.ts");
  const waveCode = read(wave);
  for (const [before,after] of [
    ["this.frames.has(chunk)", "false"], ["bytes.length > 480000", "bytes.length >= 480000"],
    ["this.frames.size >= 12000", "this.frames.size > 12000"], ["a - b", "b - a"],
    ["peak <= 8", "peak < 8"], ["8000, 24", "16000, 24"], ["value & 128", "value & 64"],
  ]) {
    writeFileSync(wave, mutate(waveCode,before,after));
    const result = integration();
    const status = result.status === 0 ? "survived" : result.status === 1 && /AssertionError/.test(result.stderr) ? "killed" : "inconclusive";
    report("business-wave.ts",before+" → "+after,status);
  }
  rmSync(api,{recursive:true,force:true});

  const ui = join(root,"artifacts/lukas-ui");
  for (const name of ["src","vitest.config.ts","package.json"]) cpSync(join(ui,name),join(dir,name),{recursive:true});
  const names = new Map();
  const tests = ["lib/phone-listener.test.ts","components/call-monitor.test.tsx","components/business-call.test.tsx","components/business-replay.test.tsx"];
  for (const [file, cases] of Object.entries(browser)) {
    const original = join(dir,"src",file);
    const test = file.endsWith("listener.ts") ? tests[0] : file.endsWith("business-call.tsx") ? tests[2] : file.endsWith("business-replay.tsx") ? tests[3] : tests[1];
    const spec = read(join(dir,"src",test));
    for (const [before,after] of cases) {
      const suffix = "-fault-"+names.size;
      const moduleName = file.replace(/\.tsx?$/, "");
      const newName = test.replace(".test.",suffix+".test.");
      const modulePath = moduleName+suffix+file.slice(moduleName.length);
      writeFileSync(join(dir,"src",modulePath),mutate(read(original),before,after));
      const key = file.endsWith("audio.ts") ? "@/lib/phone-audio" : "./"+moduleName.split("/").pop();
      writeFileSync(join(dir,"src",newName),mutate(spec,'"'+key+'"','"'+key+suffix+'"'));
      names.set(newName,[file,before+" → "+after]);
    }
  }
  function run(files) {
    const out = join(dir,"results.json");
    rmSync(out,{force:true});
    const child = spawnSync(process.execPath,[join(root,"node_modules/vitest/vitest.mjs"),"run",...files,
      "--maxWorkers=2","--reporter=json","--outputFile="+out],{cwd:dir,encoding:"utf8",timeout:300000});
    if (child.error) throw child.error;
    return JSON.parse(read(out));
  }
  const clean = run(tests);
  if (!clean.success || clean.numPassedTestSuites < 2) throw Error("Browser baseline failed: "+JSON.stringify(clean.testResults.filter(x=>x.status!=="passed")).slice(-1200));
  const results = run([...names.keys()]);
  for (const [name,args] of names) {
    const test = results.testResults.find(test=>test.name.endsWith(name));
    const killed = test?.assertionResults.some(a=>a.status==="failed" && a.failureMessages.some(m=>/AssertionError|expected .* to |Unable to find an element/i.test(m)));
    report(...args, killed ? "killed" : test?.status==="passed" ? "survived" : "inconclusive");
  }
  console.log(outcomes.filter(x=>x==="killed").length+"/"+outcomes.length+" targeted faults detected");
} finally { rmSync(dir,{recursive:true,force:true}); }
