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

/** Six pictures tell what the app is for. The order is the order in the store. */
const shots = [
  { picture: "02-answer", back: "#d2f36f", ink: "#1d1e1b", de: "Frag nach. Mit Quelle.", en: "Ask. See the source." },
  { picture: "04-approval", back: "#f3f3ee", ink: "#1d1e1b", de: "Erst fragen, dann senden", en: "He asks before he sends" },
  { picture: "08-inbox", back: "#1d1e1b", ink: "#d2f36f", de: "Unterwegs entscheiden", en: "Decide on the go" },
  { picture: "11-notice-answer", back: "#d2f36f", ink: "#1d1e1b", de: "Zu jeder Meldung nachfragen", en: "Question every notice" },
  { picture: "07-plan", back: "#f3f3ee", ink: "#1d1e1b", de: "Pläne, die weitergehen", en: "Plans that go somewhere" },
  { picture: "13-stopped", back: "#1d1e1b", ink: "#d2f36f", de: "Ein Druck, alles steht", en: "One tap stops everything" },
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
    await page.setContent(`<!doctype html><style>
      @font-face { font-family: Manrope; font-weight: 200 800; src: url(data:font/woff2;base64,${font}) }
      * { margin: 0; box-sizing: border-box }
      body { width: 1206px; height: 2622px; overflow: hidden; background: ${shot.back}; display: flex; flex-direction: column; align-items: center }
      h1 { height: 560px; padding: 0 90px; display: grid; place-content: center; text-align: center; text-wrap: balance;
           font: 800 118px/1.06 Manrope; letter-spacing: -0.035em; color: ${shot.ink} }
      img { display: block; width: 1000px; border: 22px solid #0c0d0b; border-radius: 150px; box-shadow: 0 0 0 3px #4a4c45, 0 50px 110px rgb(0 0 0 / .28) }
    </style><h1>${shot[language]}</h1><img src="${find(join(source, folder), shot.picture)}" alt="">`);
    await page.evaluate(async () => { await document.fonts.ready; await document.querySelector("img").decode(); });
    await page.screenshot({ path: join(target, store, `${index + 1}-${shot.picture.slice(3)}.png`) });
  }
}
await browser.close();
console.log(`${shots.length} pictures per language in ${target}`);
