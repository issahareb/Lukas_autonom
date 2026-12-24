// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libVideoFramesMessages as localizedCopy } from "../locales/de";
import { selectFrames, selectExpression, type VideoPlan } from "./video-plan";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, readdir, rm, stat, open } from "node:fs/promises";
import { accessSync, constants, statSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const execFileAsync = promisify(execFile);

// Operator configuration only. Skip relative and empty PATH entries. An
// explicit but invalid override must never execute some other program.
function executable(candidate: string): boolean {
  if (!path.isAbsolute(candidate)) return false;
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

export function resolveFfmpeg(): string | null {
  const configured = process.env.FFMPEG_BIN?.trim();
  if (configured) return executable(configured) ? configured : null;
  const name = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    if (executable(candidate)) return candidate;
  }
  return null;
}

// Refuse inputs outside this envelope. These are rejection thresholds, never a sampling policy.
const MAX_SECONDS = 600;
const MAX_FRAMES = 36_000;
const RATE = 24_000;
type AudioSeconds = 15 | 30;
const inputOptions = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,ogg,mpeg,mpegts,flv,asf,h264,hevc",
  "-threads",
  "2",
];

export type AudioWindow = {
  track: number;
  start: number;
  samples: number;
  channels: number;
  splitAt?: number;
  wav: () => Promise<string>;
};
export type VideoSheet = { times: number[]; jpeg: () => Promise<string> };
export type DetailImage = { frame: number; time: number; view: string; jpeg: () => Promise<string> };
export type DecodedClip = {
  sheets: VideoSheet[];
  frameCount: number;
  audio: AudioWindow[];
  selection?: { sourceCount: number; ids: number[]; overflow: number };
  details?: DetailImage[];
};
export class VideoError extends Error {
  constructor(
    public readonly code: "decoder" | "invalid" | "limits" | "audio" | "frames" | "budget",
    reason?: string,
  ) {
    super(reason ?? code);
  }
}
type Stream = {
  index: number;
  codec_type: string;
  width: number;
  height: number;
  channels: number;
  start_time?: string;
  duration?: string;
  nb_frames?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
};

function wavHeader(bytes: number, channels: number) {
  const b = Buffer.alloc(44);
  b.write("RIFF");
  b.writeUInt32LE(bytes + 36, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * channels * 2, 28);
  b.writeUInt16LE(channels * 2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(bytes, 40);
  return b;
}

function readTimes(stdout:string, hashes?:string[]) {
  const values = stdout.split(/\r?\n/).filter(l=>l && !l.startsWith("#"))
    .map(l=>{
      const fields=l.split(",");
      if (hashes) hashes.push(fields[5]?.trim() ?? "");
      return Number(fields[2])/1e6;
    });
  if (!/^#tb 0:\s+1\/1000000/m.test(stdout) || !values.length ||
      values.some((v,i)=>!Number.isFinite(v) || (i>0 && v<values[i-1]!))) throw new VideoError("invalid");
  if (values.length>MAX_FRAMES || values[values.length-1]!-values[0]!>MAX_SECONDS) throw new VideoError("limits");
  return values;
}

// Streaming the low-resolution file in bounded blocks keeps memory independent
// of video length. Regional differences can reveal small local transitions.
async function motion(file:string, count:number, signal:AbortSignal) {
  const pixels=64*36;
  if ((await stat(file)).size !== count*pixels) throw new VideoError("invalid");
  const input=await open(file,"r");
  const mean:number[]=[],local:number[]=[];
  const data=Buffer.alloc(pixels*128), previous=Buffer.alloc(pixels);
  const blocks=new Uint32Array(8*6);
  try {
    for(let i=0;i<count;i+=128) {
      signal.throwIfAborted();
      const bytes=Math.min(128,count-i)*pixels;
      for(let filled=0;filled<bytes;) {
        const {bytesRead}=await input.read(data,filled,bytes-filled,i*pixels+filled);
        if (!bytesRead) throw new VideoError("invalid");
        filled+=bytesRead;
      }
      for(let k=0;k<bytes;k+=pixels) {
        blocks.fill(0);
        let sum=0;
        for(let j=0;j<pixels;j++) {
          const value=data[k+j]!;
          const diff=Math.abs(value-previous[j]!);
          previous[j]=value;
          const block=Math.floor(j/384)*8+((j%64)>>3);
          blocks[block]=blocks[block]!+diff;
          sum+=diff;
        }
        mean.push(i===0&&k===0?0:sum/pixels);
        local.push(i===0&&k===0?0:Math.max(...blocks)/48);
      }
    }
  } finally { await input.close(); }
  return {mean,local};
}

async function decode(dir: string, binary: string, signal: AbortSignal, config: AudioSeconds | VideoPlan): Promise<DecodedClip> {
  const plan=typeof config==="number" ? undefined : config;
  const audioSeconds=typeof config==="number" ? config : config.window;
  const probe = path.join(
    path.dirname(realpathSync(binary)),
    process.platform === "win32" ? "ffprobe.exe" : "ffprobe",
  );
  if (!executable(probe)) throw new VideoError("decoder");
  const input = path.join(dir, "upload");
  // No shell, no remote protocols, no playlists, no filename supplied by the uploader.
  const options = {
    signal,
    timeout: 180_000,
    killSignal: "SIGKILL" as const,
    maxBuffer: 8 * 1024 * 1024,
    env: { LC_ALL: "C", SystemRoot: process.env.SystemRoot },
  };
  const meta = await execFileAsync(
    probe,
    [
      "-v",
      "error",
      ...inputOptions,
      "-show_entries",
      "stream=index,codec_type,width,height,duration,start_time,nb_frames,channels:stream_disposition=attached_pic:stream_side_data=rotation:format=duration",
      "-of",
      "json",
      "-i",
      input,
    ],
    { ...options, timeout: 20_000 },
  );
  const info: { streams: Stream[]; format?: { duration?: string } } = JSON.parse(meta.stdout);
  const pictures = info.streams.filter((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const tracks = info.streams.filter((s) => s.codec_type === "audio");
  if (pictures.length !== 1) throw new VideoError("invalid");
  const v = pictures[0]!;
  if (
    tracks.length > 4 ||
    Number(info.format?.duration) > MAX_SECONDS ||
    v.width * v.height > 33_554_432 ||
    Number(v.nb_frames) > MAX_FRAMES ||
    [v, ...tracks].some((s) => Number(s.duration) > MAX_SECONDS)
  )
    throw new VideoError("limits");

  const args = ["-nostdin", "-v", "error", "-xerror", "-copyts", ...inputOptions, "-i", input];
  const rotated = v.side_data_list?.some((s) => Math.abs(s.rotation ?? 0) % 180 === 90);
  const portrait = rotated ? v.width > v.height : v.height > v.width;
  const [w, h] = portrait ? [216, 384] : [384, 216];
  const manifestArgs = [
    "-map","[manifest]","-fps_mode","passthrough","-enc_time_base","1:1000000",
    "-c:v","rawvideo","-threads","1","-frames:v",String(MAX_FRAMES+1),
    "-f","framehash","-hash","sha256","pipe:1",
  ];
  let source: number[] | undefined;
  let selection: DecodedClip["selection"];
  const details: DetailImage[]=[];
  let filter="";
  if (plan?.mode==="overview" || plan?.mode==="detail") {
    const temp=path.join(dir,"motion.gray");
    const result=await execFileAsync(binary,[
      ...args,"-filter_complex_threads","2","-filter_complex",
      "[0:"+v.index+"]scale=64:36,format=gray,split=2[manifest][thumb]",
      ...manifestArgs,"-map","[thumb]","-fps_mode","passthrough","-frames:v",String(MAX_FRAMES+1),
      "-c:v","rawvideo","-threads","1","-f","rawvideo",temp,
    ],options);
    const hashes:string[]=[];
    const pts=readTimes(result.stdout,hashes);
    if (Number(v.nb_frames)>0 && Number(v.nb_frames)!==pts.length) throw new VideoError("invalid");
    source=pts;
    const {mean,local}=await motion(temp,pts.length,signal);
    await rm(temp);
    const {indexes,overflow}=selectFrames(pts,mean,local,hashes);
    selection={sourceCount:pts.length,ids:indexes.map(i=>i+1),overflow};
    filter=selectExpression(indexes);

    if (plan.mode==="detail") {
      const offset=plan.at;
      if (offset!==undefined && offset>pts.at(-1)!-pts[0]! &&
          !(Number(v.duration)>offset)) throw new VideoError("invalid");
      // For a requested playback time use the currently displayed frame, not
      // an unrelated later transition. Automatic mode targets the largest change.
      let pick=0;
      for(let i=1;i<pts.length;i++) {
        if (offset!==undefined ? pts[i]!-pts[0]!<=offset+1e-8 :
            mean[i]!+local[i]!/4>mean[pick]!+local[pick]!/4) pick=i;
      }
      const horizontal=plan.region==="left"?"0":plan.region==="right"?"iw-ow":"(iw-ow)/2";
      const vertical=plan.region==="top"?"0":plan.region==="bottom"?"ih-oh":"(ih-oh)/2";
      const full=path.join(dir,"full.jpg"), zoom=path.join(dir,"zoom.jpg");
      const size=portrait?"432:768":"768:432";
      const scale="scale="+size+":force_original_aspect_ratio=decrease,setsar=1,format=yuvj420p";
      const out=(label:string,file:string)=>["-map",label,"-frames:v","1","-q:v","2","-threads","1","-update","1",file];
      // The selected frame is split before downscaling. The zoom uses half
      // the original width and height, never a crop of a contact sheet.
      const views=await execFileAsync(binary,[
        ...args,"-filter_complex_threads","2","-filter_complex",
        "[0:"+v.index+"]"+selectExpression([pick])+"split=3[stamp][whole][part];"+
        "[stamp]scale=64:36,format=gray[manifest];[whole]"+scale+"[full];"+
        "[part]crop=max(2\\,trunc(iw/4)*2):max(2\\,trunc(ih/4)*2):"+horizontal+":"+vertical+","+scale+"[zoom]",
        ...manifestArgs,...out("[full]",full),...out("[zoom]",zoom),
      ],options);
      const detailTimes=readTimes(views.stdout);
      if (detailTimes.length!==1 || detailTimes[0]!==pts[pick]) throw new VideoError("invalid");
      for(const [view,file] of [["whole",full],[plan.region??"center",zoom]] as const) {
        if (!(await stat(file)).size) throw new VideoError("invalid");
        details.push({view,frame:pick+1,time:pts[pick]!,jpeg:()=>readFile(file,"base64")});
      }
    }
  }
  // Timestamp and grid output always come from the same selected stream.
  const grid = path.join(dir, "sheet-%06d.jpg");
  const { stdout } = await execFileAsync(
    binary,
    [
      ...args,
      "-filter_complex_threads",
      "2",
      "-filter_complex",
      "[0:" +
        v.index +
        "]" + filter + "scale=" +
        w +
        ":" +
        h +
        ":force_original_aspect_ratio=decrease,pad=" +
        w +
        ":" +
        h +
        ":(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,split=2[manifest][tiles];[tiles]tile=4x4:color=black[grid]",
      ...manifestArgs,
      "-map",
      "[grid]",
      "-fps_mode",
      "passthrough",
      "-q:v",
      "3",
      "-threads",
      "1",
      "-frames:v",
      String(MAX_FRAMES / 16 + 1),
      grid,
    ],
    options,
  );
  const times=readTimes(stdout);
  if (selection && source) {
    if (times.length!==selection.ids.length ||
        selection.ids.some((id,i)=>times[i]!==source![id-1])) throw new VideoError("invalid");
  } else if (Number(v.nb_frames)>0 && Number(v.nb_frames)!==times.length) throw new VideoError("invalid");
  const files = (await readdir(dir)).filter((f) => /^sheet-\d{6}\.jpg$/.test(f)).sort();
  if (files.length !== Math.ceil(times.length / 16)) throw new VideoError("invalid");
  const sheets = files.map((name, i) => ({
    times: times.slice(i * 16, (i + 1) * 16),
    jpeg: () => readFile(path.join(dir, name), "base64"),
  }));

  const audio: AudioWindow[] = [];
  for (const track of tracks) {
    const channels = track.channels === 1 ? 1 : 2;
    const file = path.join(dir, "audio-" + track.index);
    const stride = 2 * channels;
    const limit = MAX_SECONDS * RATE * stride;
    // Keep silent samples and the final partial window. Read one window at a time.
    await execFileAsync(
      binary,
      [
        ...args,
        "-map",
        "0:" + track.index,
        "-ac",
        String(channels),
        "-ar",
        String(RATE),
        "-f",
        "s16le",
        "-fs",
        String(limit + 1),
        file,
      ],
      options,
    );
    const size = (await stat(file)).size;
    if (size > limit) throw new VideoError("limits");
    if (!size || size % stride) throw new VideoError("invalid");
    const start = Number(track.start_time ?? 0);
    if (!Number.isFinite(start)) throw new VideoError("invalid");
    const chunk = audioSeconds * RATE * stride;
    for (let offset = 0; offset < size; offset += chunk) {
      const bytes = Math.min(chunk, size - offset);
      audio.push({
        track: track.index,
        start: start + offset / stride / RATE,
        samples: bytes / stride,
        channels,
        ...(plan && bytes/stride>15*RATE ? { splitAt:start+offset/stride/RATE+15 } : {}),
        async wav() {
          const handle = await open(file, "r");
          try {
            const data = Buffer.alloc(bytes);
            let filled = 0;
            while (filled < bytes) {
              const { bytesRead } = await handle.read(data, filled, bytes - filled, offset + filled);
              if (!bytesRead) throw new VideoError("invalid");
              filled += bytesRead;
            }
            return Buffer.concat([wavHeader(bytes, channels), data]).toString("base64");
          } finally {
            await handle.close();
          }
        },
      });
    }
  }
  audio.sort((a, b) => a.start - b.start || a.track - b.track);
  return { sheets, frameCount: times.length, audio, selection, details };
}

// Keep the private media directory alive only for the duration of this review.
export async function withDecodedVideo<T>(
  video: string | AsyncIterable<Buffer>,
  signal: AbortSignal,
  review: (clip: DecodedClip) => Promise<T>,
  config: AudioSeconds | VideoPlan = 15,
): Promise<T> {
  signal.throwIfAborted();
  const seconds=typeof config==="number"?config:config.window;
  if (seconds !== 15 && seconds !== 30) throw new VideoError("limits");
  const binary = resolveFfmpeg();
  if (!binary)
    throw new VideoError(
      "decoder",
      process.env.FFMPEG_BIN?.trim() ? localizedCopy.invalidFfmpegPath : localizedCopy.missingFfmpeg,
    );
  const dir = await mkdtemp(path.join(tmpdir(), "lukas-video-"));
  try {
    let clip: DecodedClip;
    try {
      await writeFile(
        path.join(dir, "upload"),
        typeof video === "string" ? Buffer.from(video, "base64") : video,
        { mode: 0o600, signal },
      );
      clip = await decode(dir, binary, signal, config);
    } catch (error) {
      signal.throwIfAborted();
      // FFmpeg diagnostics can contain user-controlled metadata and private paths.
      throw error instanceof VideoError ? error : new VideoError("invalid");
    }
    signal.throwIfAborted();
    return await review(clip);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Export an uploaded track without a model, SSH, a user-supplied path or URL.
// A 192 kb/s CBR stream gives a bounded output. Reject long tracks instead of
// handing back the first ten minutes as if they were the complete recording.
export async function exportMp3(video: string | AsyncIterable<Buffer>, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted();
  const binary = resolveFfmpeg();
  if (!binary) throw new VideoError("decoder");
  const dir = await mkdtemp(path.join(tmpdir(), "lukas-mp3-"));
  try {
    const input = path.join(dir, "upload");
    const output = path.join(dir, "track.mp3");
    await writeFile(input, typeof video === "string" ? Buffer.from(video, "base64") : video, { mode: 0o600, signal });
    const { stdout } = await execFileAsync(binary, [
      "-nostdin", "-v", "error", "-xerror", "-abort_on", "empty_output",
      ...inputOptions, "-i", input, "-map", "0:a:0", "-vn", "-sn", "-dn",
      "-map_metadata", "-1", "-map_chapters", "-1", "-threads", "1",
      "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "192k",
      "-t", String(MAX_SECONDS + 1), "-fs", "16000000", "-progress", "pipe:1", output,
    ], { signal, timeout: 90000, killSignal: "SIGKILL", maxBuffer: 512 * 1024,
      env: { LC_ALL: "C", SystemRoot: process.env.SystemRoot } });
    const duration = Number([...stdout.matchAll(/^out_time_us=(\d+)/gm)].at(-1)?.[1]);
    if (!(duration > 0)) throw new VideoError("audio");
    if (duration > (MAX_SECONDS + 0.1) * 1e6 || (await stat(output)).size >= 16000000)
      throw new VideoError("limits");
    return await readFile(output, { signal });
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof VideoError ? error : new VideoError("audio");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
