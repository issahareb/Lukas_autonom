// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Draws the app icon: the whole tile is Lukas' black glass, with his friendly face on it. Calculated instead of
// painted, so every edge is sharp in every size:
//   node apps/ios/scripts/icon.mjs [<target folder>]
import { copyFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const target = process.argv[2] ?? fileURLToPath(new URL("../Lukas/Assets.xcassets/AppIcon.appiconset", import.meta.url));
const size = 1024, fine = 4;

const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const linear = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
/** Ice blue, and the same light behind the glass for brows and cheeks. */
const light = linear("#a9c4ff"), faint = linear("#465f9c");

// Distances to the shapes, negative inside. The tile reaches from -1 to 1.
const circle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;
const bar = (x, y, from, to, cy, r) => Math.hypot(x - clamp(x, from, to), y - cy) - r;
/** Part of a ring with round ends. `up`: the middle of the arc is at the top. `r` may change towards the ends. */
function arc(x, y, cx, cy, radius, half, up, r) {
  const dx = x - cx, dy = (y - cy) * (up ? -1 : 1), angle = clamp(Math.atan2(dx, dy), -half, half);
  return Math.hypot(dx - radius * Math.sin(angle), dy - radius * Math.cos(angle)) - r(Math.abs(angle) / half);
}
const bright = (x, y) => Math.min(
  circle(x, y, -0.455, -0.159, 0.2365), circle(x, y, 0.455, -0.159, 0.2365),
  arc(x, y, 0, -0.033, 0.4747, 0.846, false, (t) => 0.091 - 0.0297 * t * t));
const dim = (x, y) => Math.min(
  bar(x, y, -0.6485, -0.2365, -0.521, 0.045), arc(x, y, 0.4545, -0.2314, 0.3318, 0.684, true, () => 0.045),
  circle(x, y, -0.7845, 0.225, 0.094), circle(x, y, 0.7845, 0.225, 0.094));

function colour(x, y) {
  const d = bright(x, y);
  if (d < 0) return light;
  if (dim(x, y) < 0) return faint;
  const glow = 0.045 * Math.exp(-d / 0.009) + 0.016 * Math.exp(-d / 0.028);
  // A lamp on the upper left corner of the glass.
  const along = (x + 0.795) * 0.809 - (y + 0.858) * 0.588, across = (x + 0.795) * 0.588 + (y + 0.858) * 0.809;
  const lamp = 0.4 * Math.exp(-((along / 0.146) ** 2) - (across / 0.06) ** 2) + 0.042 * Math.exp(-((along / 0.6) ** 2) - (across / 0.092) ** 2);
  return light.map((value) => value * glow + lamp);
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), frame = Buffer.alloc(8);
  frame.writeUInt32BE(data.length, 0); frame.writeUInt32BE(crc32(body), 4);
  return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
}

for (const [name, grey] of [["icon", false], ["icon-tinted", true]]) {
  // Three channels: the App Store refuses an icon with transparency.
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    let sum = [0, 0, 0];
    for (let i = 0; i < fine; i++) for (let j = 0; j < fine; j++) {
      const c = colour(((column + (i + 0.5) / fine) / size) * 2 - 1, ((row + (j + 0.5) / fine) / size) * 2 - 1);
      sum = sum.map((value, k) => value + clamp(c[k]) / fine ** 2);
    }
    // iOS colours this one itself, so his eyes are as light as they can be.
    if (grey) sum = sum.fill(clamp((0.2126 * sum[0] + 0.7152 * sum[1] + 0.0722 * sum[2]) * 1.6));
    // A trace of noise keeps the soft gradients from showing steps. The same on every run.
    const noise = ((Math.sin(row * 12.9898 + column * 78.233) * 43758.5453) % 1) * 0.5;
    sum.forEach((value, k) => { rows[row * (size * 3 + 1) + 1 + column * 3 + k] = clamp(Math.round(value ** (1 / 2.2) * 255 + noise), 0, 255); });
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  writeFileSync(`${target}/${name}.png`, Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}
// The same picture on the dark home screen. Without its own file iOS would change it.
copyFileSync(`${target}/icon.png`, `${target}/icon-dark.png`);
