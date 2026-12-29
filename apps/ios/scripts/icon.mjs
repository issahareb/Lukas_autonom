// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Draws the three app icons from the face of the dashboard. Needs Playwright with Chromium:
//   node apps/ios/scripts/icon.mjs
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("../Lukas/Assets.xcassets/AppIcon.appiconset/", import.meta.url));

const face = ({ shell, visor, ear, line, lime }) => `
  <rect x="4" y="35" width="8" height="18" rx="4" fill="${ear}"/><rect x="68" y="35" width="8" height="18" rx="4" fill="${ear}"/>
  <path d="M42 18L47 9" stroke="${line}" stroke-width="2.4" stroke-linecap="round"/><circle cx="48" cy="8" r="4.2" fill="${lime}"/>
  <rect x="9" y="17" width="62" height="51" rx="21" fill="${shell}"/><rect x="15" y="27" width="50" height="33" rx="14" fill="${visor}"/>
  <rect x="24.5" y="33.4" width="9" height="12" rx="4.5" fill="${lime}"/><rect x="46.5" y="33.4" width="9" height="12" rx="4.5" fill="${lime}"/>
  <path d="M32 50Q40 62 49 49Q42 53 32 50Z" fill="${lime}" stroke="${lime}" stroke-width="1.3" stroke-linejoin="round"/>`;

const icons = {
  "icon.png": { background: "#d2f36f", shell: "#f6f4ec", visor: "#171917", ear: "#9fae6a", line: "#7d8a52", lime: "#d2f36f", dot: "#171917" },
  "icon-dark.png": { background: "#171815", shell: "#e8e5dc", visor: "#0e0f0d", ear: "#8d8c80", line: "#8d8c80", lime: "#d2f36f" },
  "icon-tinted.png": { background: "#000000", shell: "#c9c9c9", visor: "#111111", ear: "#7a7a7a", line: "#7a7a7a", lime: "#ffffff" },
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
for (const [name, colors] of Object.entries(icons)) {
  let art = face(colors);
  if (colors.dot) art = art.replace(`r="4.2" fill="${colors.lime}"`, `r="4.2" fill="${colors.dot}"`);
  await page.setContent(`<style>*{margin:0}</style><svg width="1024" height="1024" viewBox="0 0 1024 1024" style="display:block">
    <rect width="1024" height="1024" fill="${colors.background}"/><g transform="translate(122 134) scale(9.75)">${art}</g></svg>`);
  await page.screenshot({ path: folder + name });
}
await browser.close();
