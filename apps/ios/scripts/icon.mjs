// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Draws the app icon from the logo in docs/assets/logo, for the iPhone and for the dashboard:
//   node apps/ios/scripts/icon.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const { chromium } = createRequire(at("../../../artifacts/lukas-ui/package.json"))("playwright");
const phone = at("../Lukas/Assets.xcassets/AppIcon.appiconset/"), web = at("../../../artifacts/lukas-ui/public/");
/** The logo for a light ground and for a dark one. */
const [light, dark] = ["lukas-logo-light", "lukas-logo"].map((name) => readFileSync(at(`../../../docs/assets/logo/${name}.svg`), "utf8"));
/** `edge` is how much of the drawing is seen around its middle. All of it is 1254. */
function drawn(logo, edge, size) {
  const start = 627 - edge / 2, cut = logo.replace('viewBox="0 0 1254 1254"', `viewBox="${start} ${start} ${edge} ${edge}" width="${size}" height="${size}"`);
  if (cut === logo) throw Error("The logo has another size now");
  return cut;
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  const paint = async (file, size, svg, ground, round = 0) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0}svg{display:block;background:${ground};border-radius:${round}px}</style>${svg}`);
    const picture = await page.screenshot({ omitBackground: !!round });
    // Three channels: the App Store refuses an icon with transparency.
    if (!round && picture[25] !== 2) throw Error("The picture has a transparent layer");
    writeFileSync(file, picture);
  };
  // Light icons carry the accent across the tile. In dark mode it lights just the eyes.
  // The tinted version is monochrome because iOS applies the Home Screen tint.
  const icons = {
    AppIcon: "#c8f04a", AppIconIce: "#a9c4ff", AppIconMint: "#a8e6c3", AppIconHoney: "#ffd27a",
    AppIconCoral: "#ff9e8a", AppIconRose: "#ffb0d0", AppIconLilac: "#cdb4ff", AppIconWhite: "#f2f2ee",
  };
  const manifest = readFileSync(phone + "Contents.json");
  for (const [name, colour] of Object.entries(icons)) {
    const dir = at(`../Lukas/Assets.xcassets/${name}.appiconset/`);
    mkdirSync(dir, { recursive: true });
    if (dir !== phone) writeFileSync(dir + "Contents.json", manifest);
    await paint(dir + "icon.png", 1024, drawn(light, 1254, 1024).replaceAll("#0000ff", "#07080c"), colour);
    await paint(dir + "icon-dark.png", 1024, drawn(dark, 1254, 1024).replaceAll("#4a6bff", colour), "#0b0c10");
    await paint(dir + "icon-tinted.png", 1024, drawn(dark, 1254, 1024).replaceAll("#4a6bff", "#a0a0a0"), "#000");
  }
  if (!process.argv.includes("--ios-only")) {
    // Android may cut a circle out of this one, so it has more room.
    await paint(web + "lukas-icon-v5.png", 512, drawn(light, 1400, 512), "#fff");
    await paint(web + "lukas-favicon-v5.png", 48, drawn(light, 1010, 48), "#fff", 11);
  }
} finally { await browser.close(); }
