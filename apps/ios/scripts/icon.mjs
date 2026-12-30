// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Draws the app icon: the whole tile is Lukas' face. The shell runs along the edge that iOS cuts, the
// glass fills the rest. Calculated instead of painted, so that the frame has the same width everywhere:
//   node apps/ios/scripts/icon.mjs [<target folder>]
import { copyFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const target = process.argv[2] ?? fileURLToPath(new URL("../Lukas/Assets.xcassets/AppIcon.appiconset", import.meta.url));
const size = 1024, fine = 3;

const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const step = (from, to, x) => { const t = clamp((x - from) / (to - from)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
const linear = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);

/** Distance to a rounded box, negative inside. The power gives the corners the soft start iOS uses. */
function box(x, y, width, height, radius, power) {
  const qx = Math.abs(x) - width + radius, qy = Math.abs(y) - height + radius;
  return Math.min(Math.max(qx, qy), 0) + (Math.max(qx, 0) ** power + Math.max(qy, 0) ** power) ** (1 / power) - radius;
}
const edge = (x, y) => box(x, y, 1, 1, 0.56, 2.3);
/** The glass is rounder than the tile, as on Lukas' head. */
const glass = (x, y) => box(x, y, 0.835, 0.835, 0.56, 2.3);

const gap = 0.014, eye = { x: 0.345, y: -0.03, width: 0.13, height: 0.205 };
const looks = {
  icon: { shell: linear("#f1efe9"), bright: 1 },
  "icon-tinted": { shell: linear("#d8d8d8"), bright: 0.9, grey: true },
};
const light = linear("#a9c4ff"), lightCore = linear("#cfdeff");

/** What the glass and the glaze see: a wide softbox above, two strips at the sides, a faint floor. */
function room(x, y) {
  const above = step(0.42, 0.455, -y) * (0.55 + 0.45 * step(0.4, 0.95, -y)) * (1 - step(0.95, 0.99, -y)) * (1 - step(0.4, 0.47, Math.abs(x) - 0.25 * (-y - 0.45)));
  const beside = step(0.6, 0.64, Math.abs(x)) * (1 - step(0.9, 0.98, Math.abs(x))) * (1 - step(0.12, 0.5, Math.abs(y + 0.1)));
  const below = step(0.6, 0.95, y) ** 2 * (1 - step(0.2, 0.7, Math.abs(x)));
  return above * 0.2 + beside * 0.075 + below * 0.03;
}

function colour(x, y, look) {
  const inside = -glass(x, y) - gap, e = 0.002, form = inside < -gap ? edge : glass;
  let nx = form(x + e, y) - form(x - e, y), ny = form(x, y + e) - form(x, y - e);
  const length = Math.hypot(nx, ny) || 1;
  nx /= length; ny /= length;
  if (inside < -gap) {
    // The shell: rolls away at the outside, almost flat in the middle, turns in towards the glass.
    const outer = Math.max(0, -edge(x, y)), u = outer / (outer + glass(x, y));
    const tilt = 0.95 * (1 - step(-0.25, 0.62, u)) - 1.3 * step(0.6, 1.02, u) ** 1.5;
    const sx = nx * Math.sin(tilt), sy = ny * Math.sin(tilt), sz = Math.cos(tilt);
    const key = Math.max(0, -0.7 * sy + 0.71 * sz), sky = 0.5 - 0.5 * sy;
    const light = (0.1 + 0.2 * sky + 0.68 * key ** 1.35) * (1.12 - 0.42 * (y * 0.5 + 0.5) ** 1.3) * (1 - 0.5 * step(0.84, 1, u));
    const gloss = 0.16 * step(0.8, 1, -0.55 * sy + 0.835 * sz - 0.12 * Math.abs(sx)) * (0.6 - 0.4 * y);
    let result = mix([0.045, 0.043, 0.036], look.shell, clamp(light + gloss, 0, 1.02));
    const seam = Math.abs(y - 0.005);
    result = result.map((value) => value * (1 - 0.4 * (1 - step(0.0015, 0.0055, seam))) + 0.03 * step(0.004, 0.008, y) * (1 - step(0.008, 0.014, y)));
    return result;
  }
  if (inside < 0) return [0.0015, 0.0015, 0.0012];
  // The glass: a shallow dome whose rim bends towards the shell.
  const bend = 0.6 * (1 - clamp(inside / 0.24)) ** 1.6;
  let gx = nx * Math.sin(bend) + x * 0.09, gy = ny * Math.sin(bend) + y * 0.09, gz = Math.cos(bend);
  const unit = Math.hypot(gx, gy, gz);
  gx /= unit; gy /= unit; gz /= unit;
  const shine = room(2 * gz * gx, 2 * gz * gy) * step(0.004, 0.014, inside);
  let result = mix([0.0052, 0.0054, 0.0044], [0.0016, 0.0016, 0.0013], step(-0.8, 0.5, y)).map((value) => value + shine);
  for (const side of [-1, 1]) {
    const d = box(x - side * eye.x, y - eye.y, eye.width, eye.height, eye.width * 0.98, 2.15);
    const glow = 0.13 * Math.exp(-Math.max(d, 0) / 0.035) + 0.012 * Math.exp(-Math.max(d, 0) / 0.13);
    result = result.map((value, i) => value + light[i] * glow);
    result = mix(result, mix(light, lightCore, step(0, -0.11, d)), 1 - step(-0.004, 0.004, d));
  }
  return result;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), frame = Buffer.alloc(8);
  frame.writeUInt32BE(data.length, 0); frame.writeUInt32BE(crc32(body), 4);
  return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
}

for (const [name, look] of Object.entries(looks)) {
  // Three channels: the App Store refuses an icon with transparency.
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    let sum = [0, 0, 0];
    for (let i = 0; i < fine; i++) for (let j = 0; j < fine; j++) {
      const c = colour(((column + (i + 0.5) / fine) / size) * 2 - 1, ((row + (j + 0.5) / fine) / size) * 2 - 1, look);
      sum = sum.map((value, k) => value + clamp(c[k]));
    }
    sum = sum.map((value) => (value / fine ** 2) * look.bright);
    if (look.grey) sum = sum.fill(0.2126 * sum[0] + 0.7152 * sum[1] + 0.0722 * sum[2]);
    // A trace of noise keeps the soft gradients from showing steps. The same on every run.
    const noise = ((Math.sin(row * 12.9898 + column * 78.233) * 43758.5453) % 1) * 0.5;
    sum.forEach((value, k) => { rows[row * (size * 3 + 1) + 1 + column * 3 + k] = clamp(Math.round(value ** (1 / 2.2) * 255 + noise), 0, 255); });
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  writeFileSync(`${target}/${name}.png`, Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}
// The white frame stays on the dark home screen too. Without its own file iOS would darken it.
copyFileSync(`${target}/icon.png`, `${target}/icon-dark.png`);
