// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export const sizes = {
  "9:16": [1080, 1920],
  "16:9": [1920, 1080],
  "1:1": [1080, 1080],
} as const;
export type Format = keyof typeof sizes;
export type Clip = {
  source: string;
  start: number;
  end: number;
  title: string;
  zoom: number;
  tone: "original" | "warm" | "mono";
  fade: boolean;
  muted: boolean;
};
export type Project = { version: 1; format: Format; clips: Clip[] };
export type Source = { id: string; file: File; url: string; seconds: number };
export const duration = (c: Clip) => c.end - c.start;
export const total = (p: Project) =>
  p.clips.reduce((s, c) => s + duration(c), 0);
export const createClip = (source: Source): Clip => ({
  source: source.id,
  start: 0,
  end: Math.min(source.seconds, 60),
  zoom: 1,
  title: "",
  tone: "original",
  fade: false,
  muted: false,
});
export const emptyProject = (): Project => ({
  version: 1,
  format: "9:16",
  clips: [],
});
export function split(c: Clip, at: number): Clip[] {
  return at - c.start >= 0.2 && c.end - at >= 0.2
    ? [
        { ...c, end: at },
        { ...c, start: at, title: "" },
      ]
    : [c];
}

// Only the loaded local files are addressable. Never interpret a project as a URL, HTML or script.
export function readProject(text: string, media: Source[]): Project {
  if (text.length > 200_000) throw Error("size");
  const p = JSON.parse(text);
  if (
    p?.version !== 1 ||
    !Object.hasOwn(sizes, p.format) ||
    typeof p.format !== "string" ||
    !Array.isArray(p.clips) ||
    !p.clips.length ||
    p.clips.length > 80
  )
    throw Error("project");
  const clips = p.clips.map((c: Clip) => {
    const source = media.find((m) => m.id === c.source);
    if (
      !source ||
      !Number.isFinite(c.start) ||
      !Number.isFinite(c.end) ||
      c.start < 0 ||
      c.end > source.seconds + 0.001 ||
      duration(c) < 0.199 ||
      !Number.isFinite(c.zoom) ||
      c.zoom < 1 ||
      c.zoom > 1.6 ||
      !["warm", "mono", "original"].includes(c.tone) ||
      typeof c.fade !== "boolean" ||
      typeof c.muted !== "boolean" ||
      typeof c.title !== "string" ||
      c.title.length > 90
    )
      throw Error("clip");
    return {
      source: c.source,
      start: c.start,
      end: c.end,
      zoom: c.zoom,
      title: c.title,
      tone: c.tone,
      fade: c.fade,
      muted: c.muted,
    };
  });
  const result: Project = { version: 1, format: p.format, clips };
  if (total(result) > 180.001) throw Error("duration");
  return result;
}

export function captions(p: Project) {
  function stamp(seconds: number) {
    return new Date(Math.round(seconds * 1000))
      .toISOString()
      .slice(11, 23)
      .replace(".", ",");
  }
  let at = 0,
    i = 0;
  return p.clips
    .map((c) => {
      const begin = at;
      at += duration(c);
      const title = c.title.replace(/[<>\r\n]/g, " ").trim();
      return title
        ? [++i, stamp(begin) + " --> " + stamp(at), title, "", ""].join("\n")
        : "";
    })
    .join("");
}

// CMX 3600 cut list, 30 fps non-drop. Originals are relinked in Resolve / Premiere.
export function edl(p: Project, media: Source[]) {
  const tc = (n: number) =>
    [108000, 1800, 30, 1]
      .map((d, i) =>
        String(Math.floor(n / d) % [24, 60, 60, 30][i]).padStart(2, "0"),
      )
      .join(":");
  let at = 0;
  return (
    "TITLE: LUKAS STUDIO\nFCM: NON-DROP FRAME\n\n" +
    p.clips
      .map((c, i) => {
        const reel = media.findIndex((m) => m.id === c.source);
        const name = media[reel].file.name.replace(/[\x00-\x1f\x7f]/g, " ");
        const start = Math.round(c.start * 30),
          frames = Math.round(duration(c) * 30);
        const line =
          String(i + 1).padStart(3, "0") +
          "  " +
          ("AX" + String(reel + 1).padStart(6, "0")) +
          " " +
          (c.muted ? "V    " : "AA/V ") +
          "C        " +
          [start, start + frames, at, at + frames].map(tc).join(" ");
        at += frames;
        return line + "\n* FROM CLIP NAME: " + name + "\n";
      })
      .join("\n")
  );
}

// Identical drawing path for the interactive preview and frame-by-frame export.
export function paint(
  canvas: HTMLCanvasElement,
  picture: HTMLVideoElement | HTMLCanvasElement | OffscreenCanvas,
  c: Clip,
  time: number,
) {
  const ctx = canvas.getContext("2d")!,
    w = canvas.width,
    h = canvas.height,
    unit = Math.min(w, h);
  const x = "videoWidth" in picture ? picture.videoWidth : picture.width;
  const y = "videoHeight" in picture ? picture.videoHeight : picture.height;
  if (!x || !y) return;
  const progress = Math.max(0, Math.min(1, time / duration(c)));
  const k =
    Math.max(w / x, h / y) *
    (1 + (c.zoom - 1) * progress * progress * (3 - 2 * progress));
  ctx.save();
  ctx.fillStyle = "#101216";
  ctx.fillRect(0, 0, w, h);
  ctx.filter =
    c.tone === "warm"
      ? "sepia(28%) saturate(135%) contrast(110%)"
      : c.tone === "mono"
        ? "grayscale(100%) contrast(115%)"
        : "none";
  ctx.drawImage(picture, (w - x * k) / 2, (h - y * k) / 2, x * k, y * k);
  ctx.filter = "none";
  if (c.title.trim()) {
    const t = Math.max(
      0,
      Math.min(1, time / Math.min(0.5, duration(c) * 0.35)),
    );
    const ease = 1 - (1 - t) ** 4;
    const gradient = ctx.createLinearGradient(0, h * 0.36, 0, h);
    gradient.addColorStop(0, "#0000");
    gradient.addColorStop(1, "#000d");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.translate(0.075 * w, h * 0.77 + (1 - ease) * unit * 0.09);
    ctx.globalAlpha = ease;
    const words = c.title.trim().split(/\s+/),
      rows = [""];
    let size = unit * 0.082;
    for (;;) {
      ctx.font = "800 " + size + "px system-ui, sans-serif";
      rows.length = 1;
      rows[0] = "";
      for (const word of words) {
        const last = rows.length - 1,
          line = (rows[last] + " " + word).trim();
        if (rows[last] && ctx.measureText(line).width > w * 0.84)
          rows.push(word);
        else rows[last] = line;
      }
      if (rows.length * size * 1.14 < h * 0.45 || size < unit * 0.04) break;
      size *= 0.88;
    }
    ctx.fillStyle = "white";
    rows.forEach((s, i) =>
      ctx.fillText(s, 0, -(rows.length - 1 - i) * size * 1.14, w * 0.84),
    );
    ctx.fillStyle = "#d4fb63";
    ctx.fillRect(0, unit * 0.035, unit * 0.17 * ease, unit * 0.01);
  }
  ctx.restore();
  if (c.fade) {
    ctx.fillStyle =
      "rgba(0,0,0," +
      (1 -
        Math.max(
          0,
          Math.min(
            1,
            time / 0.24,
            (duration(c) - time) / 0.24,
            Math.min(progress, 1 - progress) * 5,
          ),
        )) +
      ")";
    ctx.fillRect(0, 0, w, h);
  }
}

// Shorten sustained quiet pauses only. Leave padding around the speech and never remove the last take.
export function speechCuts(c: Clip, activity: number[], step = 0.05): Clip[] {
  const intervals: { start: number; end: number }[] = [];
  for (const [i, level] of activity.entries()) {
    if (level < 0.012) continue;
    const from = Math.max(c.start, c.start + i * step - 0.18),
      to = Math.min(c.end, c.start + (i + 1) * step + 0.22);
    const last = intervals.at(-1);
    if (last && from - last.end < 0.36) last.end = to;
    else if (to > from) intervals.push({ start: from, end: to });
  }
  if (!intervals.length || intervals.some((s) => s.end - s.start < 0.2))
    return [c];
  if (intervals[0].start - c.start < 0.35) intervals[0].start = c.start;
  if (c.end - intervals[intervals.length - 1].end < 0.35)
    intervals[intervals.length - 1].end = c.end;
  return intervals.map((x, i) => ({ ...c, ...x, title: i ? "" : c.title }));
}

// Nondestructive styles. Each cut keeps its own timing, title and audio.
export function looks(p: Project): Project[] {
  return (["original", "mono", "warm"] as const).map((tone, i) => ({
    ...p,
    clips: p.clips.map((clip, j) => ({
      ...clip,
      tone,
      zoom: [1.07, 1.22, 1.14][i] + (j % 2) * 0.04,
      fade: i === 2,
    })),
  }));
}

// Portable rough cut. Placeholder media paths deliberately point to a local folder.
// A recipient relinks the original clips in Final Cut. Never include chat URLs or credentials.
export function fcpxml(p: Project, media: Source[]) {
  const [width, height] = sizes[p.format];
  const xml = (s: string) =>
    s
      .replace(/[\x00-\x1f\ufffe\uffff]/g, " ")
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const time = (n: number) => String(n) + "/30s";
  const used = media.filter((m) => p.clips.some((c) => c.source === m.id));
  const assets = used.map((m, i) => {
    const name = m.file.name.replace(/[\\/:]/g, "_");
    const location = encodeURIComponent(name).replaceAll("'", "%27");
    return (
      '<asset id="r' +
      (i + 2) +
      '" name="' +
      xml(name) +
      '" start="0s" duration="' +
      time(Math.ceil(m.seconds * 30)) +
      '" hasVideo="1"><media-rep kind="original-media" src="file:///LukasMedia/' +
      location +
      '"/></asset>'
    );
  });
  let at = 0;
  const cuts = p.clips.map((c) => {
    const ref = used.findIndex((m) => m.id === c.source);
    const length = Math.round(duration(c) * 30);
    const tag =
      '<asset-clip ref="r' +
      (ref + 2) +
      '" name="' +
      xml(used[ref].file.name) +
      '" offset="' +
      time(at) +
      '" start="' +
      time(Math.round(c.start * 30)) +
      '" duration="' +
      time(length) +
      '">';
    at += length;
    return (
      tag +
      '<adjust-conform type="fill"/>' +
      (c.muted ? '<adjust-volume amount="-96dB"/>' : "") +
      "</asset-clip>"
    );
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10"><resources><format id="r1" frameDuration="1/30s" width="' +
    width +
    '" height="' +
    height +
    '"/>' +
    assets.join("") +
    '</resources><library><event name="Lukas Studio"><project name="Lukas Studio"><sequence format="r1" duration="' +
    time(at) +
    '" tcStart="0s" tcFormat="NDF"><spine>' +
    cuts.join("") +
    "</spine></sequence></project></event></library></fcpxml>"
  );
}
