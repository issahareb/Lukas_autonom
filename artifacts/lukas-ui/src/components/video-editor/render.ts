// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {
  Input,
  ALL_FORMATS,
  BlobSource,
  CanvasSink,
  AudioBufferSink,
  AudioBufferSource,
  CanvasSource,
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  BufferTarget,
  canEncodeVideo,
  canEncodeAudio,
} from "mediabunny";
import {
  type Clip,
  speechCuts,
  type Project,
  type Source,
  duration,
  paint,
  sizes,
  total,
} from "./timeline";

const open = (m: Source) =>
  new Input({ formats: ALL_FORMATS, source: new BlobSource(m.file) });

// Compare adjacent low-resolution frames. Cuts are suggestions and can be undone in one step.
export async function detect(
  m: Source,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  const input = open(m);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw Error("decode");
    const sink = new CanvasSink(track, {
      width: 48,
      height: 27,
      fit: "contain",
      poolSize: 2,
    });
    const times = Array.from(
      { length: Math.ceil((end - start) * 4) },
      (_, i) => start + i / 4,
    );
    let last: Uint8ClampedArray | undefined,
      i = 0;
    const points = [start];
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      signal.throwIfAborted();
      const time = times[i++];
      if (!frame) continue;
      const ctx = frame.canvas.getContext("2d") as CanvasRenderingContext2D;
      const pixels = ctx.getImageData(0, 0, 48, 27).data;
      if (
        last &&
        time - points[points.length - 1] >= 0.75 &&
        end - time >= 0.75 &&
        points.length < 40
      ) {
        let diff = 0;
        for (let j = 0; j < pixels.length; j++)
          diff += Math.abs(pixels[j] - last[j]);
        if (diff / (48 * 27 * 3) > 42) points.push(time);
      }
      last = pixels;
    }
    return [...points, end];
  } finally {
    input.dispose();
  }
}

export async function render(
  p: Project,
  media: Source[],
  signal: AbortSignal,
  progress: (value: number) => void,
  model?: string,
) {
  const [width, height] = sizes[p.format],
    rate = 48000,
    fps = 30;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const inputs = new Map<string, Input>();
  const load = (id: string) => {
    if (!inputs.has(id)) inputs.set(id, open(media.find((m) => m.id === id)!));
    return inputs.get(id)!;
  };
  try {
    const audio = await Promise.all(
      p.clips.map((c) =>
        c.muted ? null : load(c.source).getPrimaryAudioTrack(),
      ),
    );
    const sound = audio.some(Boolean);
    const mp4 =
      (await canEncodeVideo("avc", { width, height, bitrate: 6_000_000 })) &&
      (!sound ||
        (await canEncodeAudio("aac", {
          numberOfChannels: 2,
          sampleRate: rate,
        })));
    if (
      !mp4 &&
      (!(await canEncodeVideo("vp9", { width, height, bitrate: 6_000_000 })) ||
        (sound &&
          !(await canEncodeAudio("opus", {
            numberOfChannels: 2,
            sampleRate: rate,
          }))))
    )
      throw Error("codec");
    const target = new BufferTarget();
    const out = new Output({
      format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
      target,
    });
    const video = new CanvasSource(canvas, {
      codec: mp4 ? "avc" : "vp9",
      bitrate: 6_000_000,
    });
    const mix = sound
      ? new AudioBufferSource({ codec: mp4 ? "aac" : "opus", bitrate: 160000 })
      : null;
    out.addVideoTrack(video, { frameRate: fps });
    if (mix) out.addAudioTrack(mix);
    if (model)
      out.setMetadataTags({
        comment:
          "Includes AI-generated video · L.U.K.A.S. · " + model.slice(0, 120),
      });
    await out.start();
    try {
      let written = 0;
      for (const [index, c] of p.clips.entries()) {
        signal.throwIfAborted();
        const track = await load(c.source).getPrimaryVideoTrack();
        if (!track || !(await track.canDecode())) throw Error("decode");
        const frames = Math.round(duration(c) * fps);
        const sink = new CanvasSink(track, { poolSize: 2 });
        const times = Array.from(
          { length: frames },
          (_, i) => c.start + i / fps,
        );
        const a = audio[index];
        // Render the corresponding sound in bounded windows, including silence for muted cuts.
        let done = 0;
        for await (const frame of sink.canvasesAtTimestamps(times)) {
          signal.throwIfAborted();
          if (!frame) throw Error("missing frame");
          if (mix && done % fps === 0) {
            const samples = (Math.min(fps, frames - done) * rate) / fps;
            const offline = new OfflineAudioContext(2, samples, rate);
            const from = times[done],
              to = from + samples / rate;
            if (a) {
              if (!(await a.canDecode())) throw Error("audio");
              const buffers = new AudioBufferSink(a);
              for await (const b of buffers.buffers(from, to)) {
                signal.throwIfAborted();
                const node = offline.createBufferSource();
                node.buffer = b.buffer;
                node.connect(offline.destination);
                node.start(
                  Math.max(0, b.timestamp - from),
                  Math.max(0, from - b.timestamp),
                );
              }
            }
            await mix.add(await offline.startRendering());
          }
          paint(canvas, frame.canvas, c, done / fps);
          await video.add(written / fps, 1 / fps);
          written++;
          done++;
          if (written % 6 === 0)
            progress(
              Math.min(99, Math.round((written * 100) / (fps * total(p)))),
            );
        }
        if (done !== frames) throw Error("incomplete");
      }
      signal.throwIfAborted();
      await out.finalize();
      if (!target.buffer?.byteLength) throw Error("empty");
      return new Blob([target.buffer], {
        type: mp4 ? "video/mp4" : "video/webm",
      });
    } catch (error) {
      await out.cancel().catch(() => {});
      throw error;
    }
  } finally {
    for (const input of inputs.values()) input.dispose();
  }
}

export async function speech(m: Source, clip: Clip, signal: AbortSignal) {
  const input = open(m);
  try {
    const audio = await input.getPrimaryAudioTrack();
    if (!audio || !(await audio.canDecode())) throw Error("audio");
    const levels: number[] = Array(Math.ceil(duration(clip) / 0.05)).fill(0);
    for await (const { buffer, timestamp } of new AudioBufferSink(
      audio,
    ).buffers(clip.start, clip.end)) {
      signal.throwIfAborted();
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        const size = Math.max(1, Math.floor(buffer.sampleRate / 100));
        for (let i = 0; i < samples.length; i += size) {
          const index = Math.floor(
            (timestamp + i / buffer.sampleRate - clip.start) / 0.05,
          );
          if (index < 0 || index >= levels.length) continue;
          let energy = 0;
          const end = Math.min(samples.length, i + size);
          for (let j = i; j < end; j++) energy += samples[j] ** 2;
          levels[index] = Math.max(
            levels[index],
            Math.sqrt(energy / (end - i)),
          );
        }
      }
    }
    return speechCuts(clip, levels);
  } finally {
    input.dispose();
  }
}
