// SPDX-License-Identifier: AGPL-3.0-only
// Intercept every request before it reaches the network, including uploads and output.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { files, workflow, installed } from "./studio/workflow.js";
const manifest = JSON.parse(
  execFileSync(
    "python3",
    [
      "-ISB",
      "-c",
      "import json,runpy;print(json.dumps({k:[f['sha256'] for f in g] for k,g in runpy.run_path('scripts/comfy-import/worker.py')['CATALOG'].items()}))",
    ],
    { encoding: "utf8" },
  ),
);
assert.deepEqual(files, manifest);
const types = ["unet_name", "clip_name", "vae_name", "ckpt_name"];
const loaders = [
  "UNETLoader",
  "CLIPLoader",
  "VAELoader",
  "CheckpointLoaderSimple",
];
const item = "lukas-11111111-2222-4333-8444-555555555555.png";
for (const key of Object.keys(files)) {
  assert(!installed(key, {}));
  for (const format of ["square", "photo", "portrait", "wide"])
    for (const quality of ["draft", "normal", "fine"])
      for (const refs of [[], [item]]) {
        const g = workflow(
          { key, seed: 1, format, quality, prompt: "synthetic" },
          refs,
        );
        assert.equal(g["9"].class_type, "SaveImage");
        if (key === "qwen") {
          assert.equal(
            g["4"].inputs["images.image_1"] !== undefined,
            refs.length === 1,
          );
          assert(!("images" in g["4"].inputs));
        } else
          assert.equal(g["6"].class_type === "VAEEncode", refs.length === 1);
        for (const node of Object.values(g))
          for (const value of Object.values(node.inputs))
            if (Array.isArray(value)) assert(g[value[0]]);
      }
}
assert.throws(() =>
  workflow(
    { key: "moss", seed: 1, prompt: "test", format: "photo", quality: "fine" },
    ["../bad"],
  ),
);
const origin = "https://synthetic.invalid";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
  });
  const errors = [],
    unexpected = [],
    jobs = [];
  let uploads = 0,
    broken = false;
  page.on("pageerror", (e) => errors.push(String(e)));
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const id = "a1234567-0000-4000-8000-0123456789ab";
  await page.route("**/*", async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      p = u.pathname;
    if (u.origin === origin) {
      if (p.startsWith("/lukas-studio-v1/")) {
        const f = p.split("/").pop();
        if (
          ["index.html", "studio.css", "workflow.js", "studio.js"].includes(f)
        )
          return route.fulfill({
            body: await readFile(new URL("./studio/" + f, import.meta.url)),
            contentType: f.endsWith(".js")
              ? "text/javascript"
              : f.endsWith(".css")
                ? "text/css"
                : "text/html",
          });
      }
      const cls = p.split("/").pop(),
        i = loaders.indexOf(cls);
      if (p.startsWith("/object_info/") && i >= 0) {
        const names = Object.entries(files).flatMap(([k, g]) =>
          k === "sdxl" ? (i === 3 ? g : []) : i < 3 ? [g[i]] : [],
        );
        return route.fulfill({
          json: {
            [cls]: {
              input: {
                required: {
                  [types[i]]: [names.map((h) => "lukas/" + h + ".safetensors")],
                },
              },
            },
          },
        });
      }
      if (p === "/upload/image") {
        uploads++;
        const name = req
          .postDataBuffer()
          .toString("latin1")
          .match(/filename="(lukas-[a-f0-9-]+.png)"/)[1];
        return route.fulfill({ json: { name, subfolder: "", type: "input" } });
      }
      if (p === "/prompt") {
        jobs.push(req.postDataJSON());
        return route.fulfill({ json: { prompt_id: id } });
      }
      if (p === "/history/" + id) {
        if (broken) return route.abort();
        return route.fulfill({
          json: {
            [id]: {
              outputs: {
                9: {
                  images: [
                    {
                      filename: "LUKAS_moss_00001_.png",
                      subfolder: "",
                      type: "output",
                    },
                  ],
                },
              },
            },
          },
        });
      }
      if (p === "/view")
        return route.fulfill({ body: pixel, contentType: "image/png" });
    }
    unexpected.push(req.url());
    return route.abort();
  });
  page.setDefaultTimeout(4500);
  await page.goto(origin + "/lukas-studio-v1/index.html");
  await page.locator("#model option").first().waitFor({ state: "attached" });
  assert.equal(await page.locator("#model option").count(), 5);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  assert.equal(jobs.length, 0);
  if (process.env.STUDIO_PICTURE)
    await page.screenshot({ path: process.env.STUDIO_PICTURE, fullPage: true });
  await page.fill("#prompt", "Synthetic mountains");
  await page.click('[data-format="portrait"]');
  await page.click("#generate");
  await page.waitForSelector("#preview");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].prompt["6"].inputs.height, 1280);
  await page.click("#edit");
  await page.selectOption("#model", "qwen");
  await page.setInputFiles("#upload", {
    name: "photo.png",
    mimeType: "image/png",
    buffer: pixel,
  });
  await page.locator("#refs button").nth(1).waitFor();
  assert.equal(uploads, 0);
  broken = true;
  await page.click("#generate");
  await page.waitForSelector("#resume");
  assert.equal(uploads, 2);
  assert.equal(jobs.length, 2);
  assert.deepEqual(jobs[1].prompt["4"].inputs["images.image_2"], ["11", 0]);
  assert(await page.isDisabled("#generate"));
  await page.reload();
  await page.waitForSelector("#resume");
  broken = false;
  await page.click("#resume");
  await page.waitForSelector("#preview");
  assert.equal(jobs.length, 2);
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  assert(
    !JSON.stringify(
      await page.evaluate(() => Object.entries(sessionStorage)),
    ).includes("mountains"),
  );
  console.log(
    "PASS: 120 graph combinations, catalog, 393px, preview, re-edit, two references, reconnect, no external traffic or replay",
  );
} finally {
  await browser.close();
}
