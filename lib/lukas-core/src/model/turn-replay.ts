// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0

import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, randomBytes } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

type Trace = { events:string[]; bytes:number; closed:boolean };
const active = new AsyncLocalStorage<Trace>();
const limit = 16 * 1024 * 1024;
const sensitive = /(?:\bBearer\s+[\w.-]{8,}|\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w-]{10,}|-----BEGIN [^\n]*PRIVATE KEY|(?:password|authorization|cookie|api[_-]?key|access[_-]?token|refresh[_-]?token|passwort|client_secret)\s*["']?\s*[:=]\s*["']?[^\s,}]{3,}|data:[^,]*;base64,)/i;

// A diagnostic failure must never change a model result, retry or settlement.
export function traceTurn(kind:string, data:unknown) {
  const trace = active.getStore();
  if (!trace || trace.closed) return;
  try {
    const event = JSON.stringify({kind, data}, (key,value) => {
      if (/^(reasoning|reasoning_details|reasoning_content|thinking|encrypted_content|signature)$/i.test(key))
        return undefined;
      if (typeof value === "string" && sensitive.test(value.replace(/\\(["'])/g,"$1")))
        throw Error("sensitive");
      if (/^(image_url|input_audio|file_data|authorization|password|access_token|api_key|cookie)$/i.test(key))
        throw Error("unsupported");
      return value;
    });
    trace.bytes += Buffer.byteLength(event);
    if (trace.bytes > limit || trace.events.length >= 2048) throw Error("limit");
    trace.events.push(event);
  } catch {
    trace.closed = true;
    trace.events.length = 0;
  }
}

// Explicit opt-in for one preselected text turn on a private development
// instance. No URL, HTTP response field, log payload or database column.
export async function withLocalReplay<T>(turn:unknown, run:()=>Promise<T>):Promise<T> {
  const key = process.env.LUKAS_REPLAY_KEY_HEX;
  if (process.env.NODE_ENV !== "development" || process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" ||
      typeof turn !== "string" || !/^[a-f0-9-]{36}$/i.test(turn) ||
      turn !== process.env.LUKAS_REPLAY_TURN || !key || !/^[a-f0-9]{64}$/i.test(key)) return run();
  const trace:Trace = {events:[],bytes:0,closed:false};
  try {
    const value = await active.run(trace,run);
    if (!trace.closed && trace.events.some(line=>line.startsWith('{"kind":"task",')) &&
        trace.events.at(-1)?.startsWith('{"kind":"final",')) {
      trace.closed = true;
      try {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm",Buffer.from(key,"hex"),iv);
        const bytes = Buffer.concat([iv,cipher.update("["+trace.events.join(",")+"]"),cipher.final(),cipher.getAuthTag()]);
        const path = join(tmpdir(),"lukas-"+turn+".replay");
        await writeFile(path,bytes,{flag:"wx",mode:0o600});
        setTimeout(()=>{ void unlink(path).catch(()=>{}); }, 3_600_000).unref();
      } catch { /* diagnostic only, never overwrite an earlier capture */ }
    }
    return value;
  } finally { trace.closed=true; trace.events.length=0; }
}
