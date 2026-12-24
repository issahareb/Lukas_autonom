// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { resolve, join } from 'node:path';
import { mkdir, statfs, readdir, realpath, lstat, unlink } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { startProxy } from './proxy.mjs';
import { createEngine } from './engine.mjs';

// One-off recovery while the browser is stopped and the mount has no inodes.
// Only plain Chromium cache files in known hash-named profiles are eligible.
// Never recurse, follow links, remove directories, or inspect stored content.
export async function recoverCacheSpace(dataDir) {
  const root = resolve(dataDir, 'profiles');
  const locations = [
    'Default/GPUCache', 'Default/DawnGraphiteCache', 'Default/DawnWebGPUCache',
    'Default/Cache/Cache_Data', 'Default/Code Cache/js', 'Default/Code Cache/wasm',
    'GrShaderCache', 'GraphiteDawnCache', 'ShaderCache'
  ];
  let deleted = 0, failed = 0;
  if (await realpath(root).catch(() => null) !== root) return {deleted, failed};
  const device = (await lstat(root)).dev;
  async function clear(dir, pattern) {
    if (await realpath(dir).catch(() => null) !== dir) return;
    if ((await lstat(dir)).dev !== device) return;
    for (const entry of await readdir(dir, {withFileTypes:true})) {
      if (!entry.isFile() || !pattern.test(entry.name)) continue;
      const file = join(dir, entry.name);
      try {
        const s = await lstat(file);
        if (!s.isFile() || s.dev !== device || s.nlink !== 1) continue;
        await unlink(file);
        deleted++;
      } catch { failed++; }
    }
  }
  for (const profile of await readdir(root, {withFileTypes:true})) {
    if (!profile.isDirectory() || !/^[a-f0-9]{64}$/.test(profile.name)) continue;
    for (const name of locations) {
      const dir = join(root, profile.name, name);
      try {
        await clear(dir, /^(?:index|data_[0-3]|f_[a-f0-9]{6,8}|[a-f0-9]{16}_[01s])$/);
        await clear(join(dir,'index-dir'), /^the-real-index$/);
      } catch { failed++; }
    }
  }
  return {deleted, failed};
}

export async function startServer({ token = process.env.LUKAS_BROWSER_TOKEN, port = Number(process.env.PORT || 8080), dataDir = process.env.BROWSER_DATA_DIR || '/data', engine: supplied } = {}) {
  if (!token || token.length < 32) throw new Error('LUKAS_BROWSER_TOKEN with at least 32 characters is required.');
  await mkdir(dataDir + '/uploads', {recursive:true,mode:0o700});
  if (!supplied) {
    // Surface inode exhaustion even when the volume still has free bytes.
    const fs = await statfs(dataDir).catch(() => null);
    if (fs) console.log(JSON.stringify({event:'browser_storage', freeInodes:fs.ffree, freeBytes:fs.bavail*fs.bsize}));
    if (fs?.files > 0 && fs.ffree === 0 && /^\/data(?:\/|$)/.test(resolve(dataDir)) &&
        process.env.RAILWAY_SERVICE_NAME === 'lukas-browser' &&
        process.env.RAILWAY_ENVIRONMENT_NAME === 'production' &&
        Date.now() < Date.parse('2026-12-24T04:30:00Z')) {
      const counts = await recoverCacheSpace(dataDir).catch(() => ({failed:1}));
      const after = await statfs(dataDir).catch(() => null);
      console.log(JSON.stringify({event:'browser_cache_recovery', ...counts,
        freeInodes:after?.ffree, freeBytes:after && after.bavail*after.bsize}));
    }
  }
  const proxy = supplied ? null : await startProxy();
  const engine = supplied || createEngine(proxy.address().port,dataDir);
  await engine.ready(); // health only becomes green after a real Chromium/JS start
  const server = http.createServer(async (req,res) => {
    res.setHeader('Content-Type','application/json'); res.setHeader('Cache-Control','no-store');
    const reply=(code,data)=>{res.writeHead(code);res.end(JSON.stringify(data));};
    if(req.method==='GET' && req.url==='/healthz') return reply(200,{status:'ok',browser:'chromium',backend:'railway'});
    const got=Buffer.from(req.headers.authorization || ''); const expected=Buffer.from('Bearer '+token);
    if(got.length!==expected.length || !timingSafeEqual(got,expected)) return reply(401,{ok:false,fehler:'Unauthorized'});
    const operation={'/render':'render','/operate':'operate','/search':'search','/search-independent':'search-independent','/watch':'watch','/takeover':'takeover','/control':'control'}[req.url];
    if(req.method!=='POST'||!operation) return reply(404,{ok:false});
    try {
      let bytes=0;const chunks=[];
      for await(const chunk of req){bytes+=chunk.length;if(bytes>128*1024)return reply(413,{ok:false,fehler:'Auftrag zu groß.'});chunks.push(chunk);}
      const input=JSON.parse(Buffer.concat(chunks).toString());
      if(!input||typeof input!=='object'||Array.isArray(input)) return reply(400,{ok:false});
      const result=await engine.run(operation,input);
      reply(200,result);
    } catch {reply(400,{ok:false,fehler:'Ungültiger oder derzeit nicht ausführbarer Browserauftrag.'});}
  });
  server.requestTimeout=180000;
  await new Promise(resolve=>server.listen(port,'::',resolve));
  return {server, async close(){await engine.close();await new Promise(resolve=>server.close(resolve));if(proxy)await new Promise(resolve=>proxy.close(resolve));}};
}
if(import.meta.url===pathToFileURL(process.argv[1] || '').href){
  const app=await startServer();
  console.log(JSON.stringify({event:'browser_ready',backend:'railway',chromium:true}));
  for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>{void app.close().then(()=>process.exit(0));setTimeout(()=>process.exit(1),10000).unref();});
}
