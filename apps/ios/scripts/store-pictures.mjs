// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Turns the pictures of the UI tests into App Store screenshots (1206 x 2622, no transparency):
//   node apps/ios/scripts/store-pictures.mjs <folder of the artifacts iphone-pictures-*> <target folder>
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const [source, target] = process.argv.slice(2);
if (!source || !target) { console.error("store-pictures.mjs <pictures> <target>"); process.exit(2); }

/**
 * Six pictures tell what the app is for. The order is the order in the store. The app itself is shown
 * as it is: only the stage, the frame and the headline are drawn here (App Review 2.3.3).
 */
const shots = [
  { picture: "21-job", de: "Gib den ganzen Auftrag ab.", en: "Hand over the whole job." },
  { picture: "23-after-the-call", de: "Lukas ruft für dich an.", en: "Lukas makes the call.", premium: true },
  { picture: "20-post", de: "Nichts geht online ohne dein Ja.", en: "Nothing goes live without your yes." },
  { picture: "24-website", de: "Deine Website, gebaut und im Blick.", en: "Your website, built and watched." },
  { picture: "07-plan", de: "Große Pläne, klare Etappen.", en: "Big plans, clear stages." },
  { picture: "08-inbox", de: "Jede Entscheidung an einem Ort.", en: "Every decision in one place." },
];

/** xcresulttool gives the files random names. manifest.json knows the names from the tests. */
function find(folder, name) {
  const attachments = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")).flatMap((test) => test.attachments ?? []);
  const hit = attachments.find((a) => a.suggestedHumanReadableName?.startsWith(name));
  const file = hit && join(folder, hit.exportedFileName);
  if (!file || !existsSync(file)) throw new Error(`${folder}: no picture ${name}. There are: ${readdirSync(folder).length} files`);
  return `data:image/png;base64,${readFileSync(file).toString("base64")}`;
}

const font = readFileSync(new URL("../../../artifacts/lukas-ui/public/fonts/manrope-latin.woff2", import.meta.url)).toString("base64");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1206, height: 2622 } });
for (const [folder, language, store] of [["german", "de", "de-DE"], ["english", "en", "en-US"]]) {
  mkdirSync(join(target, store), { recursive: true });
  for (const [index, shot] of shots.entries()) {
    // One light runs behind all six, so they belong together when the store shows them side by side.
    await page.setContent(`<!doctype html><style>
      @font-face { font-family: Manrope; font-weight: 200 800; src: url(data:font/woff2;base64,${font}) }
      * { margin: 0; box-sizing: border-box }
      body { width: 1206px; height: 2622px; overflow: hidden; position: relative; background: #131411 }
      .light { position: absolute; top: 0; left: ${-index * 1206}px; width: ${shots.length * 1206}px; height: 2622px;
               background: radial-gradient(2300px 1500px at 24% 58%, rgb(169 196 255 / .26), transparent 70%),
                           radial-gradient(2600px 1300px at 78% 40%, rgb(169 196 255 / .20), transparent 70%),
                           linear-gradient(#1b1c18, #0e0f0c) }
      h1 { position: absolute; left: 125px; right: 90px; top: 112px; height: 330px; display: flex; align-items: flex-end;
           text-wrap: balance; font: 600 112px/1.1 Manrope; letter-spacing: -0.035em; color: #f6f6f0 }
      .premium { position: absolute; left: 125px; top: 96px; padding: 11px 30px 13px; border-radius: 99px; font: 600 36px/1.3 Manrope;
                 color: #1b1c18; background: #a9c4ff }
      .phone { position: absolute; left: 125px; top: 530px; width: 956px; padding: 8px; border-radius: 160px;
               background: linear-gradient(135deg, #8f918a, #3a3b37 22%, #5d5f59 50%, #2b2c29 78%, #7b7d76);
               box-shadow: 0 70px 160px rgb(0 0 0 / .6), 0 0 0 2px rgb(0 0 0 / .5) }
      .bezel { padding: 18px; border-radius: 152px; background: #050504 }
      img { display: block; width: 100%; border-radius: 134px }
    </style><div class="light"></div>${shot.premium ? '<div class="premium">Premium</div>' : ""}<h1>${shot[language]}</h1>
    <div class="phone"><div class="bezel"><img src="${find(join(source, folder), shot.picture)}" alt=""></div></div>`);
    await page.evaluate(async () => { await document.fonts.ready; await document.querySelector("img").decode(); });
    await page.screenshot({ path: join(target, store, `${index + 1}-${shot.picture.slice(3)}.png`) });
  }
}
await browser.close();
console.log(`${shots.length} pictures per language in ${target}`);
