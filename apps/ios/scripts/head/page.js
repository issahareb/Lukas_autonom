// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Runs in the browser that head.mjs opens: draws pictures of the model and writes the model file.
import * as THREE from "three";
import { USDZExporter } from "three/examples/jsm/exporters/USDZExporter.js";
import { strFromU8, strToU8, unzipSync, zipSync } from "three/examples/jsm/libs/fflate.module.js";
import { buildHead, show, studio } from "./model.js";

let faces, head, renderer, scene, camera;

export function start(given) {
  faces = given;
  ({ head } = buildHead(faces));
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.NoToneMapping;
  scene = new THREE.Scene();
  const light = new THREE.CanvasTexture(studio());
  light.mapping = THREE.EquirectangularReflectionMapping;
  light.colorSpace = THREE.SRGBColorSpace;
  scene.environment = new THREE.PMREMGenerator(renderer).fromEquirectangular(light).texture;
  scene.environmentIntensity = 1.4;
  const key = new THREE.DirectionalLight("#fffdf4", 1.1);
  key.position.set(-30, 60, 70);
  scene.add(key, head);
  camera = new THREE.PerspectiveCamera(20, 1, 10, 600);
  camera.position.set(0, 3, 236);
  camera.lookAt(0, 3, 0);
}

const base64 = (bytes) => { let text = ""; for (let k = 0; k < bytes.length; k += 32768) text += String.fromCharCode(...bytes.subarray(k, k + 32768)); return btoa(text); };
const png = (canvas) => canvas.toDataURL("image/png").split(",")[1];

export function picture({ size, expression = "neutral", yaw = 0, pitch = 0, background, zoom = 1, middle = 3 }) {
  renderer.setPixelRatio(1);
  renderer.setSize(size, size);
  scene.background = background ? new THREE.Color(background) : null;
  show(head, faces, expression);
  head.rotation.set(pitch, yaw, 0);
  camera.position.y = middle;
  camera.zoom = zoom; camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  return png(renderer.domElement);
}

export async function model() {
  head.rotation.set(0, 0, 0);
  // Hidden parts would be left out, and the app needs all of them.
  head.traverse((part) => { part.visible = true; part.scale.set(1, 1, 1); });
  const alone = new THREE.Scene();
  alone.add(head);
  // The writer reads the matrix of every part, and only drawing or this line works them out.
  alone.updateMatrixWorld(true);
  const bytes = await new USDZExporter().parseAsync(alone, { quickLookCompatible: false });
  scene.add(head);
  return base64(smaller(new Uint8Array(bytes)));
}

/** Three decimals of an 80 wide face are plenty. The format wants the content of every file at a multiple of 64. */
function smaller(bytes) {
  const files = {};
  let offset = 0;
  for (const [name, content] of Object.entries(unzipSync(bytes))) {
    // The writer states two types wrongly. The checker of the format rejects them.
    const data = name === "model.usda" ? strToU8(strFromU8(content).replaceAll("token inputs:varname", "string inputs:varname").replaceAll("token inputs:in.connect", "float2 inputs:in.connect"))
      : !name.startsWith("geometries/") ? content
      : strToU8(strFromU8(content).replace(/(?<!usda )-?\d+\.\d+(?:e[-+]\d+)?/g, (number) => String(Number(Number(number).toFixed(3)))));
    // An extra field needs four bytes for itself.
    const missing = (64 - (offset + 30 + name.length) % 64) % 64, padding = missing > 0 && missing < 4 ? missing + 64 : missing;
    files[name] = padding ? [data, { extra: { 12345: new Uint8Array(padding - 4) } }] : data;
    offset += 30 + name.length + padding + data.length;
  }
  return zipSync(files, { level: 0 });
}

/** One picture for each expression: shown until the model is loaded, and where 3D graphics are missing. */
export const still = (expression) => picture({ size: 512, expression });

/** The icon of the app: the same head on lime, on dark and in shades of grey. */
export function icon({ background, grey }) {
  const data = picture({ size: 1024, expression: "happy", yaw: -0.12, pitch: 0.05, background, zoom: 0.92, middle: 7 });
  if (!grey) return data;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const paint = canvas.getContext("2d");
  paint.filter = "grayscale(1)";
  paint.drawImage(renderer.domElement, 0, 0);
  return png(canvas);
}

export const light = () => png(studio());
