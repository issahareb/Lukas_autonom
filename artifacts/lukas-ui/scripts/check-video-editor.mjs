// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run from the repository root with FFmpeg, FFprobe and Playwright installed.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const dir = await mkdtemp(join(tmpdir(), "lukas-cut-"));
let browser, server;
try {
  const film = join(dir, "test.mp4"),
    result = join(dir, "rendered");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=360x640:r=30:d=1",
    "-f",
    "lavfi",
    "-i",
    "color=blue:s=360x640:r=30:d=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=450:duration=2",
    "-filter_complex",
    "[0:v][1:v]concat=n=2:v=1:a=0[v]",
    "-map",
    "[v]",
    "-map",
    "2:a",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    film,
  ]);
  const bundle = await build({
    stdin: {
      loader: "tsx",
      resolveDir: resolve("artifacts/lukas-ui"),
      contents:
        'import {createRoot} from "react-dom/client";import {CutButton} from "./src/components/video-editor";import {LanguageProvider} from "./src/lib/i18n";createRoot(document.querySelector("main")).render(<LanguageProvider><CutButton/></LanguageProvider>)',
    },
    tsconfig: "artifacts/lukas-ui/tsconfig.json",
    jsx: "automatic",
    format: "esm",
    outfile: join(dir, "test.js"),
    bundle: true,
    write: false,
  });
  server = createServer((req, res) => {
    const part = bundle.outputFiles.find((f) => f.path === dir + req.url);
    if (!part)
      return res.end(
        '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/test.css"><main></main><script type=module src="/test.js"></script>',
      );
    res.setHeader(
      "Content-Type",
      req.url.endsWith(".js") ? "text/javascript" : "text/css",
    );
    res.end(part.contents);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    locale: "de-DE",
    isMobile: true,
    hasTouch: true,
  });
  const address = "http://127.0.0.1:" + server.address().port;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === address
      ? route.continue()
      : route.abort(),
  );
  await page.goto(address);
  const press = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await press("Video schneiden");
  const files = page.locator("input[type=file]");
  await files.first().setInputFiles(film);
  await page.locator("canvas").waitFor();
  await press("Szenen erkennen");
  await page.locator(".cut-track button").nth(1).waitFor();
  await page.locator(".cut-controls input[type=text]").fill("Studio");
  await press("Nach rechts");
  await page.locator(".cut-track button").first().click();
  await page.getByLabel("Originalton").uncheck();
  await press("Version merken");
  const save = page.waitForEvent("download");
  await press("Projekt sichern");
  const project = join(dir, "edit.json");
  await (await save).saveAs(project);
  const parsed = JSON.parse(await readFile(project, "utf8"));
  assert.deepEqual(
    parsed.clips.map((c) => [c.start, c.end, c.title, c.muted]),
    [
      [1, 2, "", true],
      [0, 1, "Studio", false],
    ],
  );
  await press("Entfernen");
  await files.last().setInputFiles(project);
  await page.locator(".cut-track button").nth(1).waitFor();
  await press("Film exportieren");
  const link = page.getByRole("link", { name: /Herunterladen/ });
  await link.waitFor({ timeout: 60000 });
  const download = page.waitForEvent("download");
  await link.click();
  await (await download).saveAs(result);
  const probe = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      result,
    ]),
  );
  assert(probe.streams.some((x) => x.width === 1080 && x.height === 1920));
  assert(probe.streams.some((x) => x.codec_type === "audio"));
  assert(Math.abs(Number(probe.format.duration) - 2) < 0.1);
  for (const [time, channel] of [
    ["0.4", 2],
    ["1.4", 0],
  ]) {
    const rgb = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      time,
      "-i",
      result,
      "-frames:v",
      "1",
      "-vf",
      "scale=1:1,format=rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    assert(rgb[channel] > 140, "wrong clip order");
    const sound = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      time,
      "-i",
      result,
      "-t",
      "0.1",
      "-ac",
      "1",
      "-f",
      "s16le",
      "-",
    ]);
    let peak = 0;
    for (let i = 0; i < sound.length; i += 2)
      peak = Math.max(peak, Math.abs(sound.readInt16LE(i)));
    assert(channel === 2 ? peak < 100 : peak > 1000, "wrong audio selection");
  }
  console.log(
    "Studio: scene split, reorder, mute, project round-trip, image and audio passed.",
  );
} finally {
  await browser?.close();
  server?.close();
  await rm(dir, { recursive: true, force: true });
}
