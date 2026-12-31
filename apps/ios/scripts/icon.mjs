// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Draws the app icon from the logo in docs/assets/logo, for the iPhone and for the dashboard:
//   node apps/ios/scripts/icon.mjs
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const { chromium } = createRequire(at("../../../artifacts/lukas-ui/package.json"))("playwright");
const phone = at("../Lukas/Assets.xcassets/AppIcon.appiconset/"), web = at("../../../artifacts/lukas-ui/public/");
const logo = readFileSync(at("../../../docs/assets/logo/lukas-logo.svg"), "utf8");
/** The logo has much room around it. `edge` is how much of the drawing is seen, with the letter in the middle. */
function drawn(edge, size) {
  const start = 255 - edge / 2, cut = logo.replace('viewBox="0 0 512 512"', `viewBox="${start} ${start + 1} ${edge} ${edge}" width="${size}" height="${size}"`);
  if (cut === logo) throw Error("The logo has another size now");
  return cut;
}

const browser = await chromium.launch();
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
  await paint(phone + "icon.png", 1024, drawn(510, 1024), "#0b0c09");
  // iOS colours this one itself. Grey eyes stay apart from the white letter.
  await paint(phone + "icon-tinted.png", 1024, drawn(510, 1024).replaceAll("#fdf8f0", "#ffffff").replaceAll("#a9c4ff", "#b4b4b4"), "#000");
  // Android may cut a circle out of this one, so it has more room.
  await paint(web + "lukas-icon-v4.png", 512, drawn(590, 512), "#0b0c09");
  await paint(web + "lukas-favicon-v4.png", 48, drawn(430, 48), "#0b0c09", 11);
} finally { await browser.close(); }
// The same picture on the dark home screen. Without its own file iOS would change it.
copyFileSync(phone + "icon.png", phone + "icon-dark.png");
