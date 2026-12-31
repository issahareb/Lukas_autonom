// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {execFileSync} from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import {reencode} from "./market";

test("market JPEG is re-encoded without private comments and refuses invalid or oversized input",async()=>{
  const frame=execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=size=48x32:color=green","-frames:v","1","-threads","1","-f","mjpeg","pipe:1"]);
  const comment=Buffer.from("synthetic-private-caption");
  const raw=Buffer.concat([frame.subarray(0,2),Buffer.from([255,254,0,comment.length+2]),comment,frame.subarray(2)]);
  const result=await reencode(raw.toString("base64"));
  assert.equal(result.includes(comment),false);
  assert.equal(result.subarray(0,2).toString("hex"),"ffd8");
  await assert.rejects(reencode(raw.subarray(0,10).toString("base64")));
  await assert.rejects(reencode(Buffer.alloc(163841).toString("base64")));
});
