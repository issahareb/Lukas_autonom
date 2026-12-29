// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Builds the 3D model of Lukas' head, its light, the still pictures for phones without 3D graphics and
// the app icons. Needs Playwright with Chromium:
//   node apps/ios/scripts/head.mjs [--preview <folder>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { chromium } = createRequire(import.meta.url)("playwright");
const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const preview = process.argv.includes("--preview") ? process.argv[process.argv.indexOf("--preview") + 1] : undefined;

/** The expressions come from the dashboard. They exist only once. */
const avatar = readFileSync(path("../../../artifacts/lukas-ui/src/components/lukas-avatar.tsx"), "utf8");
const faces = new Function("return " + /const faces = (\{[\s\S]*?\n\})/.exec(avatar)[1])();

const bundle = await build({ entryPoints: [path("head/page.js")], bundle: true, write: false, format: "iife", globalName: "lukas", minify: true });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", (error) => { throw error; });
await page.setContent("<body></body>");
await page.addScriptTag({ content: bundle.outputFiles[0].text });
await page.evaluate((faces) => lukas.start(faces), faces);

const save = (file, base64) => writeFileSync(file, Buffer.from(base64, "base64"));
if (preview) {
  mkdirSync(preview, { recursive: true });
  for (const [name, options] of Object.entries({
    front: {}, left: { yaw: -0.55, pitch: 0.1 }, right: { yaw: 0.6, pitch: -0.12 }, below: { pitch: -0.4 },
    dark: { background: "#171815", yaw: 0.25 }, lime: { background: "#d2f36f", expression: "happy", yaw: -0.2, pitch: 0.06 },
  })) save(`${preview}/${name}.png`, await page.evaluate((options) => lukas.picture(options), { size: 700, background: "#fefefc", ...options }));
  for (const expression of Object.keys(faces)) save(`${preview}/face-${expression}.png`, await page.evaluate((options) => lukas.picture(options), { size: 360, background: "#fefefc", expression, yaw: 0.12 }));
} else {
  const model = path("../Lukas/Model/");
  mkdirSync(model, { recursive: true });
  const file = await page.evaluate(() => lukas.model());
  // Without their positions both eyes lie on top of each other and the antenna hides inside the head.
  const places = Object.fromEntries(["EyeLeft", "EyeRight", "EarLeft", "EarRight", "Antenna", "Bulb"].map((name) =>
    [name, new RegExp(`def Xform "${name}"[\\s\\S]*?matrix4d xformOp:transform = \\((?:\\s*\\([^)]*\\),){3}\\s*\\(([^)]*)\\)`).exec(Buffer.from(file, "base64").toString("latin1"))?.[1].split(",").map(Number)]));
  if (!(places.EyeLeft?.[0] < -5 && places.EyeRight?.[0] > 5 && places.EarLeft?.[0] < -20 && places.EarRight?.[0] > 20 && places.Antenna?.[1] > 20 && places.Bulb?.[1] > 5))
    throw Error("The parts of the head are not where they belong: " + JSON.stringify(places));
  save(model + "Lukas.usdz", file);
  save(model + "Studio.png", await page.evaluate(() => lukas.light()));
  for (const expression of Object.keys(faces)) save(`${model}Head-${expression}.png`, await page.evaluate((name) => lukas.still(name), expression));
  const icons = path("../Lukas/Assets.xcassets/AppIcon.appiconset/");
  // A screenshot has no alpha channel. The App Store refuses an icon with one.
  const plain = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  for (const [name, look] of Object.entries({ icon: { background: "#d2f36f" }, "icon-dark": { background: "#171815" }, "icon-tinted": { background: "#000000", grey: true } })) {
    const data = await page.evaluate((look) => lukas.icon(look), look);
    await plain.setContent(`<style>body{margin:0}img{display:block}</style><img src="data:image/png;base64,${data}">`);
    await plain.screenshot({ path: `${icons}${name}.png` });
  }
}
await browser.close();
