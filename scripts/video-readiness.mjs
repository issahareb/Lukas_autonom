// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Local configuration checks only. Do not query providers, SSH, the browser or a database.
import {spawnSync} from "node:child_process";
import {realpathSync} from "node:fs";
import {dirname,join} from "node:path";
import {resolveFfmpeg} from "../artifacts/api-server/src/lib/video-frames.ts";
import {scratchAvailable,videoQuota} from "../artifacts/api-server/src/lib/media-capacity.ts";

function version(bin,name) {
  if (!bin) return null;
  const r=spawnSync(bin,["-version"],{timeout:5000,encoding:"utf8",env:{PATH:process.env.PATH}});
  return r.status===0 && r.stdout.startsWith(name+" version ") ? r.stdout.split(/\s+/)[2] : null;
}
const ffmpeg=resolveFfmpeg();
const sibling=ffmpeg && join(dirname(realpathSync(ffmpeg)),process.platform==="win32"?"ffprobe.exe":"ffprobe");
const env=process.env;
const state={
  ffmpeg:version(ffmpeg,"ffmpeg"),ffprobe:version(sibling,"ffprobe"),
  scratchReady:await scratchAvailable(),quotaMiB:videoQuota()/2**20,
  executionDisabled:env.LUKAS_EXECUTION_BACKEND?.trim().toLowerCase()==="disabled",
  browserConfigured:!!env.LUKAS_BROWSER_URL?.trim(),
  sshSettingsPresent:Object.keys(env).some(k=>k.startsWith("VPS_SSH_") && !!env[k]),
  zeroVideoRequests:env.LUKAS_VIDEO_MAX_REQUESTS==="0"
};
console.log(JSON.stringify(state,null,2));
if (!state.ffmpeg || !state.ffprobe || !state.scratchReady || !state.quotaMiB ||
    (process.argv.includes("--require-no-vps") &&
    (!state.executionDisabled || !state.browserConfigured || state.sshSettingsPresent))) process.exitCode=1;
