// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function openReplay(bytes,key) {
  if (!/^[0-9a-f]{64}$/i.test(key ?? "") || bytes.length < 30 || bytes.length > 17*1024*1024)
    throw Error("Invalid replay input");
  const cipher = createDecipheriv("aes-256-gcm",Buffer.from(key,"hex"),bytes.subarray(0,12));
  cipher.setAuthTag(bytes.subarray(-16));
  const events = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString());
  return replay(events);
}

// Ordered fixture, never a dispatch table. No network, tool imports or fallback.
export function replay(events) {
  const requests = new Map(), usage = new Map(), replies = new Map(), steps = [];
  let task, answer;
  for (const {kind,data} of events) {
    if (kind === "task") task = data.content;
    if (kind === "final") answer = data.answer;
    const table = kind === "request" ? requests : kind === "reply" ? replies : kind === "usage" ? usage : null;
    if (table) {
      if (!data.attemptId || table.has(data.attemptId)) throw Error("Duplicate or missing attempt");
      table.set(data.attemptId,data);
    }
    if (kind === "batch") {
      if (data.calls.length !== data.results.length) throw Error("Partial batch");
      data.calls.forEach((call,i)=>{
        const result = data.results[i];
        if (result.role !== "tool" || result.tool_call_id !== call.id || typeof result.content !== "string")
          throw Error("Missing tool result");
        steps.push({call,result:result.content});
      });
    }
  }
  if (!task || !answer || !requests.size || requests.size !== usage.size ||
      [...replies.keys()].some(id=>!requests.has(id))) throw Error("Incomplete turn");
  const attempts = [...requests].map(([id,request])=>{
    const receipt = usage.get(id), reply = replies.get(id);
    if (!receipt || (receipt.status === "ok" && !reply)) throw Error("Incomplete attempt");
    return {request,receipt,reply};
  });
  let index = 0;
  return {task,answer,attempts,steps,
    next(name,args) {
      const entry = steps[index];
      if (!entry || entry.call.name !== name || entry.call.arguments !== args) throw Error("Replay diverged");
      index++;
      return entry.result;
    },
    finish() { if (index !== steps.length) throw Error("Unconsumed steps"); },
  };
}

// Compare identical task inputs only. Even identical actions and wording
// do not substitute for independent quality and autonomy review.
export function compare(before,after) {
  if (before.task !== after.task) throw Error("Different tasks");
  const metrics = turn => {
    const rows = turn.attempts.map(a=>a.receipt);
    const total = field => rows.every(r=>Number.isFinite(r[field]) && r[field]>=0)
      ? rows.reduce((n,r)=>n+r[field],0) : null;
    const count = names=>turn.steps.filter(s=>names.includes(s.call.name)).length;
    return {calls:rows.length,actions:turn.steps.length,discovery:count(["mcp_find_tool"]),
      browser:count(["browser_do","browse_page"]),cacheWrite:total("cacheWrite"),
      reportedUsd:total("reportedUsd"),failures:rows.filter(r=>r.status!=="ok").length};
  };
  const a=metrics(before), b=metrics(after);
  return {before:a,after:b,reportedSavingUsd:a.reportedUsd===null || b.reportedUsd===null
    ? null : a.reportedUsd-b.reportedUsd,quality:null,autonomy:null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const before = openReplay(readFileSync(process.argv[2]),process.env.LUKAS_REPLAY_KEY_HEX);
  if (process.argv[3]) {
    const after = openReplay(readFileSync(process.argv[3]),process.env.LUKAS_REPLAY_AFTER_KEY_HEX ?? process.env.LUKAS_REPLAY_KEY_HEX);
    console.log(JSON.stringify(compare(before,after)));
  } else {
  const {attempts,steps} = before;
  const sum = field => attempts.every(a=>Number.isFinite(a.receipt[field]) && a.receipt[field]>=0)
    ? attempts.reduce((n,a)=>n+a.receipt[field],0) : null;
  console.log(JSON.stringify({attempts:attempts.length,actions:steps.length,
    failures:attempts.filter(a=>a.receipt.status!=="ok").length,
    input:sum("input"),output:sum("output"),cacheRead:sum("cacheRead"),cacheWrite:sum("cacheWrite"),
    reportedUsd:sum("reportedUsd"),quality:null,autonomy:null}));
}
}
