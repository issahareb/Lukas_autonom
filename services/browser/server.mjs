// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import http from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, statfs } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { startProxy } from './proxy.mjs';
import { createEngine } from './engine.mjs';
import { FILM_REQUEST_LIMIT } from './film.mjs';

export async function startServer({ token = process.env.LUKAS_BROWSER_TOKEN, port = Number(process.env.PORT || 8080), dataDir = process.env.BROWSER_DATA_DIR || '/data', engine: supplied } = {}) {
  if (!token || token.length < 32) throw new Error('LUKAS_BROWSER_TOKEN with at least 32 characters is required.');
  await mkdir(dataDir + '/uploads', {recursive:true,mode:0o700});
  if (!supplied) {
    // Surface inode exhaustion even when the volume still has free bytes.
    const fs = await statfs(dataDir).catch(() => null);
    if (fs) console.log(JSON.stringify({event:'browser_storage', freeInodes:fs.ffree, freeBytes:fs.bavail*fs.bsize}));
  }
  const proxy = supplied ? null : await startProxy();
  const engine = supplied || createEngine(proxy.address().port,dataDir);
  await engine.ready(); // health only becomes green after a real Chromium/JS start
  const server = http.createServer(async (req,res) => {
    res.setHeader('Content-Type','application/json'); res.setHeader('Cache-Control','no-store');
    const reply=(code,data)=>{res.writeHead(code);res.end(JSON.stringify(data));};
    if(req.method==='GET' && req.url==='/healthz') return reply(200,{status:'ok',browser:'chromium',backend:'railway',walletProtocol:2,film:1,schutz:1});
    const got=Buffer.from(req.headers.authorization || ''); const expected=Buffer.from('Bearer '+token);
    if(got.length!==expected.length || !timingSafeEqual(got,expected)) return reply(401,{ok:false,fehler:'Unauthorized'});
    const operation={'/cloud/v1/live':'cloud-live','/cloud/v1/form':'cloud-form','/wallet/v2/operate':'operate','/wallet/v2/control':'control','/guarded/v1/operate':'operate','/render':'render','/operate':'operate','/search':'search','/search-independent':'search-independent','/watch':'watch','/takeover':'takeover','/control':'control','/study':'study','/film':'film'}[req.url];
    if(req.method!=='POST'||!operation) return reply(404,{ok:false});
    try {
      let bytes=0;const chunks=[];const limit=operation==='film'?FILM_REQUEST_LIMIT:128*1024;
      for await(const chunk of req){bytes+=chunk.length;if(bytes>limit){res.setHeader('Connection','close');return reply(413,{ok:false,fehler:'Auftrag zu groß.'});}chunks.push(chunk);}
      const input=JSON.parse(Buffer.concat(chunks).toString());
      if(!input||typeof input!=='object'||Array.isArray(input)) return reply(400,{ok:false});
      const sensitive = input.tresor || input.eingaben?.some(e => e.art === 'einsetzen');
      if (sensitive && !req.url.startsWith('/wallet/v2/')) return reply(400,{ok:false});
      // Work without its own card and the address that checks every element belong together.
      if (Boolean(input.schutz) !== (req.url==='/guarded/v1/operate')) return reply(400,{ok:false});
      for (const [name, entry] of Object.entries(input.tresor || {})) {
        if (!entry.domain || typeof entry.domain !== 'string') return reply(400,{ok:false});
        if (name.startsWith('KARTE_')) {
          const merchants = (process.env.LUKAS_WALLET_MERCHANTS || '').split(',').map(x => x.trim());
          if (!merchants.includes(entry.domain) || name.includes('PRUEFZIFFER')) return reply(403,{ok:false});
        }
      }
      const ticket=input.executionTicket;
      delete input.executionTicket;
      if(ticket!==undefined && (!ticket || !["operate","cloud-live","cloud-form"].includes(operation) ||
         ![ticket.action,ticket.attempt].every(x=>typeof x==="string" && /^[0-9a-f-]{36}$/i.test(x))))return reply(400,{ok:false});
      const original=ticket?JSON.parse(JSON.stringify(input)):null;
      const result=await engine.run(operation,input);
      if(!ticket)return reply(200,result);
      const proof=createHmac("sha256",token).update(JSON.stringify(["lukas.execution.v2",ticket.action,ticket.attempt,
        [req.url,original],result])).digest("hex");
      reply(200,{proof,result});
    } catch {reply(400,{ok:false,fehler:'Ungültiger oder derzeit nicht ausführbarer Browserauftrag.'});}
  });
  server.requestTimeout=180000;
  await new Promise(resolve=>server.listen(port,'::',resolve));
  return {server, async close(){await engine.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});if(proxy)await new Promise(resolve=>proxy.close(resolve));}};
}
if(import.meta.url===pathToFileURL(process.argv[1] || '').href){
  const app=await startServer();
  console.log(JSON.stringify({event:'browser_ready',backend:'railway',walletProtocol:2,chromium:true}));
  for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>{void app.close().then(()=>process.exit(0));setTimeout(()=>process.exit(1),10000).unref();});
}
