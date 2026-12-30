// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Lukas' head as a 3D model. All numbers use the 80 × 80 grid of the drawn face in the dashboard, so
 * every expression stays the same: one unit here is one unit there, x to the right, y up, z to the viewer.
 */
import * as THREE from "three";

const SHELL = { a: 31, b: 25.5, c: 25, n: 3.3, m: 2.5 };
const EAR = { a: 6, b: 9.4, c: 9.4, n: 2.7, m: 2.7 };
const VISOR = { x: 0, y: -1, halfWidth: 25, halfHeight: 16.5, radius: 14 };
const at = (x, y) => [x - 40, 42.5 - y];

export const colors = { shell: "#fbf8f0", rim: "#e6e2d6", ear: "#cfccbf", visor: "#0a0b09", light: "#a9c4ff", spark: "#ff6a3d", metal: "#a3a295", dots: "#8d8c80" };

/** How far the front of the head stands out at a place. */
function front(x, y) {
  const { a, b, c, n, m } = SHELL;
  const flat = Math.abs(x / a) ** n + Math.abs(y / b) ** n;
  return flat >= 1 ? 0 : c * (1 - flat ** (m / n)) ** (1 / m);
}

/** A box with fully rounded sides. The formula has no edges, so light runs over it without a break. */
function pebble({ a, b, c, n, m }, segments) {
  const positions = [], normals = [], index = [];
  const sides = [[[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]]];
  for (const [face, right, up] of sides) {
    const start = positions.length / 3;
    for (let j = 0; j <= segments; j++) for (let i = 0; i <= segments; i++) {
      // Even angles instead of even steps, otherwise the corners get all the points.
      const s = Math.tan((i / segments - 0.5) * Math.PI / 2), t = Math.tan((j / segments - 0.5) * Math.PI / 2);
      const d = [0, 1, 2].map((k) => (face[k] + s * right[k] + t * up[k]) * [a, b, c][k]);
      const flat = Math.abs(d[0] / a) ** n + Math.abs(d[1] / b) ** n;
      const scale = (flat ** (m / n) + Math.abs(d[2] / c) ** m) ** (-1 / m);
      const p = d.map((value) => value * scale);
      const plane = Math.abs(p[0] / a) ** n + Math.abs(p[1] / b) ** n;
      const slope = plane ? plane ** (m / n - 1) : 0;
      const normal = new THREE.Vector3(
        slope * Math.sign(p[0]) * Math.abs(p[0] / a) ** (n - 1) / a,
        slope * Math.sign(p[1]) * Math.abs(p[1] / b) ** (n - 1) / b,
        Math.sign(p[2]) * Math.abs(p[2] / c) ** (m - 1) / c).normalize();
      positions.push(...p); normals.push(normal.x, normal.y, normal.z);
    }
    const row = segments + 1;
    for (let j = 0; j < segments; j++) for (let i = 0; i < segments; i++) {
      const q = start + j * row + i;
      index.push(q, q + 1, q + row + 1, q, q + row + 1, q + row);
    }
  }
  return build(positions, normals, index);
}

function build(positions, normals, index, uvs) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  if (uvs?.length) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

/**
 * Raises any flat shape from the curved front of the head. `edge` says how far inside a point lies.
 * The rim is round, and the walls go below the surface, so a part can move without leaving a gap.
 */
function relief({ edge, box: [left, bottom, right, top], step, height, round, depth = 2.4, origin = [0, 0], base = 0, uv }) {
  const z = (x, y) => front(x, y) + base + height * Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, Math.max(0, edge(x, y)) / round)) ** 2));
  const e = 0.02;
  const slope = (f, x, y) => [(f(x + e, y) - f(x - e, y)) / (2 * e), (f(x, y + e) - f(x, y - e)) / (2 * e)];
  const columns = Math.ceil((right - left) / step), rows = Math.ceil((top - bottom) / step);
  const points = new Map(), positions = [], normals = [], uvs = [], index = [], borders = new Map();
  const inside = (i, j) => edge(left + i * step, bottom + j * step) > 0;
  const add = (x, y, height3d, normal) => {
    positions.push(x - origin[0], y - origin[1], height3d); normals.push(...normal); if (uv) uvs.push(...uv(x, y));
    return positions.length / 3 - 1;
  };
  const point = (i, j) => {
    const key = i + "," + j;
    if (!points.has(key)) {
      let x = left + i * step, y = bottom + j * step;
      // Points just outside move onto the outline.
      if (!inside(i, j)) for (let k = 0; k < 4; k++) {
        const [gx, gy] = slope(edge, x, y), length = gx * gx + gy * gy || 1, d = edge(x, y);
        x -= d * gx / length; y -= d * gy / length;
      }
      const inner = Math.max(edge(x, y), 0.12) - edge(x, y);
      const [ex, ey] = slope(edge, x, y);
      const [zx, zy] = slope(z, x + ex * inner, y + ey * inner);
      const normal = new THREE.Vector3(-zx, -zy, 1).normalize();
      points.set(key, { id: add(x, y, z(x, y), normal.toArray()), x, y });
    }
    return points.get(key);
  };
  const triangle = (a, b, c) => {
    if (Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) < 1e-6) return;
    index.push(a.id, b.id, c.id);
    for (const [p, q] of [[a, b], [b, c], [c, a]]) if (!borders.delete(q.id + "," + p.id)) borders.set(p.id + "," + q.id, [p, q]);
  };
  for (let j = -1; j <= rows; j++) for (let i = -1; i <= columns; i++) {
    const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
    const count = corners.filter(([k, l]) => inside(k, l)).length;
    if (!count) continue;
    const [a, b, c, d] = corners.map(([k, l]) => point(k, l));
    // The diagonal runs along the outline.
    if (inside(i, j) === inside(i + 1, j + 1) && inside(i, j)) { triangle(a, b, c); triangle(a, c, d); }
    else { triangle(a, b, d); triangle(b, c, d); }
  }
  for (const [p, q] of borders.values()) {
    const normal = [(q.y - p.y), -(q.x - p.x), 0], length = Math.hypot(...normal) || 1;
    const unit = normal.map((v) => v / length);
    const low = Math.min(z(p.x, p.y), z(q.x, q.y)) - depth;
    const ids = [add(p.x, p.y, z(p.x, p.y), unit), add(p.x, p.y, low, unit), add(q.x, q.y, low, unit), add(q.x, q.y, z(q.x, q.y), unit)];
    index.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  return build(positions, normals, index, uvs);
}

const roundedBox = ({ x, y, halfWidth, halfHeight, radius }) => (px, py) => {
  const dx = Math.abs(px - x) - halfWidth + radius, dy = Math.abs(py - y) - halfHeight + radius;
  return radius - Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - Math.min(Math.max(dx, dy), 0);
};

/** The path commands of the drawn face as lines of points. */
function lines(path) {
  const found = [];
  let last;
  for (const [, command, rest] of path.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    const v = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === "M") { last = v; found.push([at(...v)]); }
    if (command === "L") { found.at(-1).push(at(...v)); last = v; }
    if (command === "Q") {
      for (let k = 1; k <= 14; k++) {
        const t = k / 14, u = 1 - t;
        found.at(-1).push(at(u * u * last[0] + 2 * u * t * v[0] + t * t * v[2], u * u * last[1] + 2 * u * t * v[1] + t * t * v[3]));
      }
      last = [v[2], v[3]];
    }
  }
  return found;
}

/** How far inside a drawn line (or a filled shape) a point lies. */
const ink = (paths, width, filled) => (x, y) => {
  let nearest = Infinity, odd = false;
  for (const path of paths) for (let k = 1; k < path.length; k++) {
    const [ax, ay] = path[k - 1], [bx, by] = path[k];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
    if (filled && (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd;
  }
  return odd ? nearest + width / 2 : width / 2 - nearest;
};

function drawn(path, width, filled = false, limit = Infinity) {
  const paths = lines(path), space = width;
  // The drawn face cuts off what lies outside the glass. Here it moves down instead.
  const lower = Math.max(0, ...paths.flat().map((p) => p[1] + width / 2 - limit));
  for (const line of paths) for (const p of line) p[1] -= lower;
  const all = paths.flat();
  const box = [Math.min(...all.map((p) => p[0])) - space, Math.min(...all.map((p) => p[1])) - space,
    Math.max(...all.map((p) => p[0])) + space, Math.max(...all.map((p) => p[1])) + space];
  return relief({ edge: ink(paths, width, filled), box, step: 0.5, height: 0.85, round: width / 2, base: 1.15 });
}

/** The light of the eyes on the glass around them. */
function glow() {
  const canvas = document.createElement("canvas");
  canvas.width = 300; canvas.height = 198;
  const paint = canvas.getContext("2d");
  paint.fillStyle = "#000"; paint.fillRect(0, 0, 300, 198);
  paint.globalCompositeOperation = "lighter";
  for (const [x, y, r, strength] of [[29, 40, 14, 0.5], [51, 40, 14, 0.5], [21.5, 50, 6.5, 0.26], [59.5, 50, 6.5, 0.26]]) {
    const px = (x - 15) * 6, py = (y - 27) * 6;
    const light = paint.createRadialGradient(px, py, 0, px, py, r * 6);
    light.addColorStop(0, `rgba(169,196,255,${strength})`); light.addColorStop(0.45, `rgba(169,196,255,${strength * 0.3})`); light.addColorStop(1, "rgba(169,196,255,0)");
    paint.fillStyle = light; paint.fillRect(0, 0, 300, 198);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const surface = (name, options) => { const made = new THREE.MeshPhysicalMaterial(options); made.name = name; return made; };

export function buildHead(faces) {
  const materials = {
    shell: surface("shell", { color: colors.shell, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.22 }),
    rim: surface("rim", { color: colors.rim, roughness: 0.5 }),
    ear: surface("ear", { color: colors.ear, roughness: 0.48, clearcoat: 0.3, clearcoatRoughness: 0.3 }),
    visor: surface("visor", { color: colors.visor, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04, emissive: "#ffffff", emissiveMap: glow() }),
    light: surface("light", { color: colors.light, roughness: 0.3, emissive: colors.light, emissiveIntensity: 0.62 }),
    metal: surface("metal", { color: colors.metal, roughness: 0.34, metalness: 0.75 }),
    bulb: surface("bulb", { color: colors.spark, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, emissive: colors.spark, emissiveIntensity: 0.42 }),
    dots: surface("dots", { color: colors.dots, roughness: 0.7 }),
  };
  const mesh = (name, geometry, material, position = [0, 0, 0]) => {
    const made = new THREE.Mesh(geometry, materials[material]);
    made.name = name; made.position.set(...position);
    return made;
  };
  const group = (name, position = [0, 0, 0]) => { const made = new THREE.Group(); made.name = name; made.position.set(...position); return made; };

  const head = group("Head");
  head.add(mesh("Shell", pebble(SHELL, 30), "shell"));
  head.add(mesh("EarLeft", pebble(EAR, 12), "ear", [-31, -1.5, 0]), mesh("EarRight", pebble(EAR, 12), "ear", [31, -1.5, 0]));

  const frame = roundedBox({ ...VISOR, halfWidth: 26.7, halfHeight: 18.2, radius: 15.7 });
  const opening = roundedBox({ ...VISOR, halfWidth: 24.6, halfHeight: 16.1, radius: 13.6 });
  const ring = (x, y) => Math.min(frame(x, y), 0.4 - opening(x, y));
  head.add(mesh("Rim", relief({ edge: ring, box: [-28, -21, 28, 19], step: 0.7, height: 1.15, round: 1.25, base: 0.1 }), "rim"));
  head.add(mesh("Visor", relief({ edge: opening, box: [-26, -19, 26, 17], step: 1.2, height: 1.0, round: 2.6, base: 0.1,
    uv: (x, y) => [(x + 25) / 50, (y + 17.5) / 33] }), "visor"));

  const antenna = group("Antenna", [2, 24, 0]);
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1.4, 6.5, 0), new THREE.Vector3(5.6, 10, 0));
  antenna.add(mesh("Stem", new THREE.TubeGeometry(curve, 14, 1.05, 12), "metal"));
  antenna.add(mesh("Socket", new THREE.SphereGeometry(3.4, 24, 14).scale(1, 0.62, 1), "ear", [0, 0.9, 0]));
  antenna.add(mesh("Bulb", new THREE.SphereGeometry(4.6, 32, 22), "bulb", [6.6, 11.4, 0]));
  head.add(antenna);

  for (const [k, x] of [-4, 0, 4].entries()) {
    const y = -21.9, slope = Math.atan((front(x, y - 0.1) - front(x, y + 0.1)) / 0.2);
    const dot = mesh("Dot" + k, new THREE.SphereGeometry(0.85, 14, 10).scale(1, 1, 0.4), "dots", [x, y, front(x, y)]);
    dot.rotation.x = -slope;
    head.add(dot);
  }

  const face = group("Face");
  const pill = roundedBox({ x: 0, y: 0, halfWidth: 4.5, halfHeight: 6, radius: 4.5 });
  for (const [name, x] of [["EyeLeft", -11], ["EyeRight", 11]]) {
    face.add(mesh(name, relief({ edge: (px, py) => pill(px - x, py - 2.5), box: [x - 5, -4, x + 5, 9], step: 0.5, height: 1.7, round: 4.2, base: 1.1, origin: [x, 2.5] }), "light", [x, 2.5, 0]));
  }
  // Eyes narrowed with joy, and closed ones. An eye pressed flat would only be a bar.
  for (const [side, x] of [["Left", 29], ["Right", 51]]) {
    face.add(mesh("Joy" + side, drawn(`M${x - 6.2} 43.4Q${x} 32.6 ${x + 6.2} 43.4`, 3.6), "light"));
    face.add(mesh("Lid" + side, drawn(`M${x - 5} 40.6Q${x} 45.4 ${x + 5} 40.6`, 3), "light"));
  }
  const filled = new Set(["happy", "wink", "delighted", "frustrated"]);
  for (const [name, { mouth, brows }] of Object.entries(faces)) {
    face.add(mesh("Mouth_" + name, drawn(mouth, 2.5, filled.has(name)), "light"));
    if (brows) face.add(mesh("Brows_" + name, drawn(brows, 2.4, false, 13), "light"));
  }
  head.add(face);
  return { head, materials };
}

/** Shows one expression by the names in the model. The app does the same. */
export function show(head, faces, name) {
  const { eyes } = faces[name], shown = ["Mouth_" + name, "Brows_" + name];
  for (const [k, side] of ["Left", "Right"].entries()) {
    head.getObjectByName("Eye" + side).scale.y = eyes[k];
    shown.push((eyes[k] < 0.15 ? "Joy" : eyes[k] < 0.25 ? "Lid" : "Eye") + side);
  }
  for (const part of head.getObjectByName("Face").children) part.visible = shown.includes(part.name);
}

/** A quiet photo studio: large soft lights and a bright floor. */
export function studio() {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 256;
  const paint = canvas.getContext("2d");
  paint.scale(0.5, 0.5);
  const sky = paint.createLinearGradient(0, 0, 0, 512);
  for (const [stop, color] of [[0, "#d9d8d0"], [0.4, "#aeada4"], [0.56, "#8f8e85"], [0.72, "#b9b7ac"], [1, "#d8d5c8"]]) sky.addColorStop(stop, color);
  paint.fillStyle = sky; paint.fillRect(0, 0, 1024, 512);
  const lamp = (x, y, width, height, blur, color) => {
    paint.save(); paint.filter = `blur(${blur / 2}px)`; paint.fillStyle = color;
    for (const shift of [-1024, 0, 1024]) { paint.beginPath(); paint.roundRect(x - width / 2 + shift, y - height / 2, width, height, Math.min(width, height) / 3); paint.fill(); }
    paint.restore();
  };
  lamp(512, 26, 1100, 64, 20, "#ffffff");
  // The same on all four sides. Every 3D engine lays such a picture around the scene differently.
  for (const side of [0, 256, 512, 768]) {
    // Where the viewer stands it is dark. Otherwise the glass of the face looks grey.
    lamp(side, 250, 210, 190, 26, "#1f201c");
    lamp(side - 62, 122, 92, 62, 7, "#ffffff");
    lamp(side + 128, 200, 34, 150, 9, "#fbfbf4");
    lamp(side, 430, 200, 50, 26, "#f0efe2");
  }
  return canvas;
}
