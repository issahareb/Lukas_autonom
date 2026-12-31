// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

// Use the real MCP reader, message constructor, model client, router and
// request serialization. No outside provider or deployment DB is needed.
for (const k of Object.keys(process.env))
  if (/^(LUKAS_|AI_INTEGRATIONS_|OPENAI_|DATABASE_URL|ADMIN_DATABASE_URL)/.test(k)) delete process.env[k];
const dir = await mkdtemp(join(process.cwd(), ".check-medien-"));
const requests = [];
const server = createServer((req, res) => {
  let payload = "";
  req.on("data", chunk => payload += chunk);
  req.on("end", () => {
    const body = JSON.parse(payload);
    requests.push(body);
    if (body.model === "reject") {
      res.writeHead(400);
      res.end("This model doesn't support the image content block. SECRET-IN-ERROR");
    } else if (body.model === "offline") {
      res.writeHead(503);
      res.end("offline");
    } else if (body.model === "old" && body.stream) {
      res.writeHead(400);
      res.end("unknown stream_options");
    } else {
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: "Textnachweis A" }, finish_reason: "stop" }] }));
    }
  });
});
try {
  const out = join(dir, "client.mjs");
  const stub = join(dir, "stub.mjs");
  await writeFile(stub, "export const openai={}; export const logger={info(){},warn(){},error(){}};");
  await build({
    stdin: {
      resolveDir: process.cwd(), loader: "ts",
      contents: [
        '@workspace/lukas-core/model/media', '@workspace/lukas-core/model/model-client',
        './src/lib/mcp-images', './src/lib/image-storage', './src/lib/ai/voice-renderer',
      ].map(p => 'export * from "' + p + '";').join('\n'),
    },
    alias: { "@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": stub },
    plugins: [{ name:"logs", setup(b) { b.onResolve({filter:/(^|\/)logger$/},()=>({path:stub})); } }],
    bundle: true, platform: "node", format: "esm", outfile: out, logLevel:"silent",
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  process.env.LUKAS_LOCAL_BASE_URL = "http://127.0.0.1:" + server.address().port + "/v1";
  const api = await import(pathToFileURL(out).href);
  // A text-only omission does not invalidate OCR, measurements or earlier
  // visual input. It cannot support a direct claim of having seen pixels.
  const note = api.withImageOmission;
  const hint = api.BILD_HINWEIS;
  for (const claim of ["I inspected the pixels in grid.png.", "I've looked at the screenshot.",
    "I can see the image.", "I have visually verified the photograph.",
    "Ich habe das Bild gesehen.", "Ich habe den Screenshot visuell geprüft.",
    "**I inspected the image** and found 20 people.", "Ich sehe auf dem Foto ein Auto."]) {
    assert.equal(note(claim, false), hint);
    assert.equal(note(claim + " OCR reports 8.", false), hint + "\n\nOCR reports 8.");
    assert.equal(note(claim, true), hint + "\n\n" + claim);
  }
  for (const text of ["I could not see the image.", "I checked the image metadata.",
    "I inspected the file with Python.", "I inspected the pixels using Python.",
    "I checked the image dimensions.", "OCR reports 8.\n42 × 84 pixels.",
    "Ich habe das Bild nicht gesehen.", "Die Farbe laut OCR ist rot.",
    "I can see the image path.", "I looked at the screenshot filename.",
    "I can see the image URL.", '{"example":"I inspected the pixels."}']) {
    assert.equal(note(text, false), hint + "\n\n" + text);
  }
  assert.equal(note(hint, false), hint);
  assert.equal(note(hint+"\nI have seen the photo.",false),hint);
  const local = model => ({ provider:"local", model, profile:"vision", reason:"test" });
  const call = (model, messages, extra = {}) => api.callLukasModel({ route:local(model), messages, ...extra });
  for (const id of ["zai.glm-5","eu.zai.glm-5:0","bedrock/zai.glm-5","GLM-5","z-ai/glm-5"])
    assert.ok(api.nurTextModell(local(id)), id);
  for (const id of ["zai.glm-5.2","glm-5v","glm-5-vision","mine","my-glm-5"])
    assert.ok(!api.nurTextModell(local(id)), id);
  process.env.LUKAS_TEXT_ONLY_MODELS = "other:mine, local:my-alias";
  assert.ok(api.nurTextModell(local("my-alias")));
  assert.ok(!api.nurTextModell(local("mine")));
  assert.ok(!api.nurTextModell({...local("my-alias"),provider:"openai"}));
  const png = {
    type: "image", mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  };
  const host = "https://example.test/mcp";
  process.env.LUKAS_MCP_IMAGE_TOOLS = JSON.stringify([[host, "read"]]);
  const result = api.mcpOutput({content:[{type:"text",text:"Quelle A"},png,png]}, host, "read", 4);
  const pictures = api.nimmBilder(4).map(api.werkzeugbildNachricht);
  assert.equal(pictures.length,2);
  const task = { role:"user", content:"Prüfe die Quellen" };
  const history = [task,
    {role:"assistant", content:null, tool_calls:[{id:"a",type:"function",function:{name:"read", arguments:"{}"}}]},
    {role:"tool",tool_call_id:"a",content:result}, ...pictures];
  const snapshot = JSON.stringify(history);
  for (const model of ["zai.glm-5","my-alias"]) {
    const r = await call(model,history);
    assert.equal(r.ausgelasseneWerkzeugbilder,2);
    assert.equal(r.sentImage,undefined);
    assert.equal(r.content,"Textnachweis A");
    const payload = JSON.stringify(requests.at(-1));
    assert.match(payload,/Quelle A/);
    assert.match(payload,/Keine Sichtprüfung/);
    assert.ok(!payload.includes(png.data) && !payload.includes("image_url"));
    assert.equal(JSON.stringify(history),snapshot);
  }
  assert.equal(requests.length,2);
  const fake = structuredClone(pictures[0]);
  const variants = [[fake], [...history,fake],
    [{role:"user",content:[{type:"file",file:{filename:"private.pdf",file_data:"private"}}]}],
    [{role:"user",content:[{type:"input_audio",input_audio:{data:"private"}}]}]];
  process.env.LUKAS_MODEL_FALLBACK_VISION = "local:m";
  for (const v of variants) await assert.rejects(call("zai.glm-5", v), api.MedienFehler);
  assert.equal(requests.length,2,"direct uploads must stop before any network request");
  const success = await call("glm-5v",history);
  assert.equal(success.ausgelasseneWerkzeugbilder,undefined);
  assert.equal(success.sentImage,true);
  assert.ok(JSON.stringify(requests.at(-1)).includes(png.data));
  assert.equal(requests.length,3);
  await assert.rejects(call("reject",history,{onDelta(){}}),
    err=>err instanceof api.MedienFehler && !err.message.includes("SECRET-IN-ERROR"));
  assert.equal(requests.length,4,"no retry or new provider after unsupported media");
  process.env.LUKAS_MODEL_FALLBACK_VISION = "local:zai.glm-5";
  await assert.rejects(call("offline",history),/503/);
  assert.equal(requests.length,5,"skip text-only fallback");
  await call("zai.glm-5",[task]);
  assert.equal(requests.length,6);
  assert.deepEqual(requests.at(-1).messages,[task]);
  await call("old",[task],{onDelta(){}});
  assert.equal(requests.length,8,"non-streaming compatibility is preserved");
  process.env.LUKAS_VOICE_POLISH = "true";
  assert.equal(await api.renderLukasVoice({systemPrompt:"",draft:"Text A",conversation:history}),"Text A");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(call("zai.glm-5",history,{signal:controller.signal}),{name:"AbortError"});
  assert.equal(requests.length,8);
  console.log("PASS model IDs, operator aliases, two MCP images, user uploads, unsupported media, fallback, cancellation and rendering");
} finally {
  if (server.listening) await new Promise(resolve=>server.close(resolve));
  await rm(dir,{recursive:true,force:true});
}
