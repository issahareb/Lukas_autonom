// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Turns the pictures of the UI tests into App Store screenshots (1320 x 2868, no transparency):
//   node apps/ios/scripts/store-pictures.mjs <folder of the artifacts iphone-pictures-*> <target folder>
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const [source, target, mode = "cloud"] = process.argv.slice(2);
if (!source || !target) { console.error("store-pictures.mjs <pictures> <target>"); process.exit(2); }

/**
 * Own-server pictures tell what the app is for. The order is the order in the store. The app itself is shown
 * as it is: only the stage, the frame and the headline are drawn here (App Review 2.3.3).
 */
const own = [
  { picture: "21-job", de: "Gib den ganzen Auftrag ab.", en: "Hand over the whole job." },
  { picture: "23-after-the-call", de: "Anrufe mit deinem Server.", en: "Calls with your server." },
  { picture: "20-post", de: "Prüfe geplante Beiträge.", en: "Review scheduled posts." },
  { picture: "24-website", de: "Deine Website, gebaut und im Blick.", en: "Your website, built and watched." },
  { picture: "07-plan", de: "Große Pläne, klare Etappen.", en: "Big plans, clear stages." },
  { picture: "08-inbox", de: "Jede Entscheidung an einem Ort.", en: "Every decision in one place." },
];

const cloud = [
  { picture: "chat", de: "Aus einer Frage werden drei Ideen.", en: "One question. Three ideas." },
  { picture: "start", de: "Womit fängst du an?", en: "Where will you start?" },
  { picture: "memory", de: "Du bestimmst, was bleibt.", en: "Choose what stays." },
  { picture: "lukas", de: "Dein Lukas im Überblick.", en: "Meet your Lukas." },
];
// For a visual audit of the earlier German capture only. Never mix with final store output.
const proof = [
  { picture: "33-first-chat", de: "Womit fängst du an?" },
  { picture: "43-meet-understood", de: "Wähle deine Erinnerungen." },
  { picture: "36-memory", de: "Du bestimmst, was bleibt." },
  { picture: "37-hosted-lukas", de: "Dein Lukas im Überblick." },
];
if (!["cloud", "self-hosted", "proof"].includes(mode)) throw new Error("Unknown listing");
const shots = mode === "cloud" ? cloud : mode === "proof" ? proof : own;
const listings = mode === "cloud" ? [["media","de","de-DE"],["media","en","en-US"]]
  : mode === "proof" ? [["account","de","DE-Vorschau"]] : [["german","de","de-DE"],["english","en","en-US"]];

/** xcresulttool gives the files random names. manifest.json knows the names from the tests. */
function find(folder, name) {
  const attachments = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")).flatMap((test) => test.attachments ?? []);
  const matches = attachments.filter(a => a.suggestedHumanReadableName?.startsWith(name + "_"));
  if (matches.length !== 1) throw new Error("Missing or ambiguous capture: " + name);
  const hit = matches[0];
  if (!/^[a-zA-Z0-9._-]+$/.test(hit.exportedFileName)) throw new Error("Unsafe attachment path");
  const file = hit && join(folder, hit.exportedFileName);
  if (!file || !existsSync(file)) throw new Error(`${folder}: no picture ${name}. There are: ${readdirSync(folder).length} files`);
  return `data:image/png;base64,${readFileSync(file).toString("base64")}`;
}

const font = readFileSync(new URL("../../../artifacts/lukas-ui/public/fonts/manrope-latin.woff2", import.meta.url)).toString("base64");
const browser = await chromium.launch(process.env.CHROMIUM ? {executablePath: process.env.CHROMIUM} : {});
const page = await browser.newPage({ viewport: { width: 1320, height: 2868 } });
for (const [folder, language, store] of listings) {
  mkdirSync(join(target, store), { recursive: true });
  for (const [index, shot] of shots.entries()) {
    // One light runs behind all views, so they belong together when the store shows them side by side.
    await page.setContent(`<!doctype html><style>
      @font-face { font-family: Manrope; font-weight: 200 800; src: url(data:font/woff2;base64,${font}) }
      * { margin: 0; box-sizing: border-box }
      body { width: 1320px; height: 2868px; overflow: hidden; position: relative; background: #131411 }
      .light { position: absolute; top: 0; left: ${-index * 1320}px; width: ${shots.length * 1320}px; height: 2868px;
               background: radial-gradient(2300px 1500px at 24% 58%, rgb(169 196 255 / .26), transparent 70%),
                           radial-gradient(2600px 1300px at 78% 40%, rgb(169 196 255 / .20), transparent 70%),
                           linear-gradient(#1B253A, #080F1D) }
      h1 { position: absolute; left: 112px; right: 112px; top: 64px; height: 450px; text-align:center; justify-content:center; display: flex; align-items: center;
           text-wrap: balance; font: 700 100px/1.14 Manrope; letter-spacing: -0.035em; color: #F5F8FF }
      .phone { position: absolute; left: 147px; top: 552px; width: 1026px; padding: 8px; border-radius: 160px;
               background: linear-gradient(135deg, #8f918a, #3a3b37 22%, #5d5f59 50%, #2b2c29 78%, #7b7d76);
               box-shadow: 0 70px 160px rgb(0 0 0 / .6), 0 0 0 2px rgb(0 0 0 / .5) }
      .bezel { padding: 18px; border-radius: 152px; background: #050504 }
      img { display: block; width: 100%; border-radius: 134px }
    </style><div class="light"></div><h1>${shot[language]}</h1>
    <div class="phone"><div class="bezel"><img src="${find(join(source, folder), mode === "cloud" ? `store-${language}-${shot.picture}` : shot.picture)}" alt=""></div></div>`);
    await page.evaluate(async () => { await document.fonts.ready; const img = document.querySelector("img"); await img.decode();
      const title = document.querySelector("h1");
      const words = document.createRange();
      words.selectNodeContents(title);
      const label = words.getBoundingClientRect(), screen = img.getBoundingClientRect();
      if (label.top < 28 || label.left < 56 || label.right > innerWidth - 56 || label.bottom + 58 > screen.top ||
        screen.bottom + 48 > innerHeight || img.naturalWidth < 1000) throw new Error("Inspect layout or source size: " + title.textContent); });
    await page.screenshot({ path: join(target, store, `${index + 1}-${shot.picture.replace(/^\d+-/, "")}.png`) });
  }
}
await browser.close();
console.log(`${shots.length} pictures per language in ${target}`);
