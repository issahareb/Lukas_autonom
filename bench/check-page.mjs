// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Loopback-only static site. Assert every request, including the download.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = fileURLToPath(new URL(".", import.meta.url));
const root = await mkdtemp(join(tmpdir(), "lukas-public-review-"));
const dest = join(root, "page");

const source = await readFile(join(directory, "prepare.py"));
const hash = createHash("sha256").update(source).digest("hex");
const revision = "a".repeat(40);
const kit = `lukas-review-${revision.slice(0, 12)}.zip`;
const types = new Map([
  [kit, "application/zip"],
  ["index.html", "text/html;charset=utf-8"],
  ["start.js", "text/javascript"],
  ["catalog.js", "text/javascript"],
  ["start.css", "text/css"],
  ["prepare.py", "text/plain"],
]);
let browser;
const requests = [],
  unexpected = [];
const server = createServer(async (req, res) => {
  const name = req.url.slice(1);
  if (!types.has(name) || req.method !== "GET") {
    unexpected.push("unexpected request");
    res.writeHead(404).end();
    return;
  }
  requests.push(name);
  res.writeHead(200, {
    "content-type": types.get(name),
    "cache-control": "no-store",
  });
  res.end(await readFile(join(dest, name)));
});
try {
  execFileSync("python3", [
    "-I",
    "-S",
    "-B",
    join(directory, "build_page.py"),
    dest,
    "--revision",
    revision,
  ]);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/";
  browser = await chromium.launch({ headless: true });
  for (const width of [320, 390, 768, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width > 900 ? 960 : 844 },
      permissions: ["clipboard-write", "clipboard-read"],
      serviceWorkers: "block",
      acceptDownloads: true,
    });
    try {
      requests.length = 0;
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on("pageerror", (e) => unexpected.push(e.message));
      page.on("console", (e) => {
        if (e.type() === "error") unexpected.push(e.text());
      });
      await context.route(/^(?!http:\/\/127\.0\.0\.1:)/, async (route) => {
        unexpected.push("unexpected external request");
        return route.abort();
      });
      page.on("request", (request) => {
        if (!request.url().startsWith(base))
          unexpected.push("unexpected network activity");
      });
      await page.goto(base + "index.html");
      const cmd = page.locator("#command");
      const link = page.locator("#link");
      const copy = page.locator("#copy");
      const fits = async () =>
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
        );
      await page.locator("#app").waitFor();
      assert.equal(await page.locator("#script-hash").textContent(), hash);
      assert.equal(await page.locator("#kit").getAttribute("href"), kit);
      assert.equal(
        await page.locator("#kit-guide").getAttribute("href"),
        "https://github.com/issahareb/Lukas_autonom/blob/" +
          revision +
          "/bench/REVIEW.md",
      );
      assert.equal(await page.locator("input, textarea").count(), 1);
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py https://github.com/sierra-research/tau2-bench",
      );
      await fits();
      if (process.env.LUKAS_PAGE_SCREENSHOTS)
        await page.screenshot({
          path: join(
            process.env.LUKAS_PAGE_SCREENSHOTS,
            "prepare-" + width + ".png",
          ),
          fullPage: true,
        });
      for (const [hash, name] of [
        ["swe", "TokenRhythm/claw-swe-bench"],
        ["wild", "InternLM/WildClawBench"],
        ["questions", "openai/grade-school-math"],
        ["project", "openai/grade-school-math"],
        ["ifeval", "google/IFEval"],
        ["tau2", "sierra-research/tau2-bench"],
      ]) {
        await page.goto(base + "index.html#" + hash);
        await page.waitForFunction(
          (fragment) =>
            document.querySelector("#link").value.includes(fragment),
          name,
        );
        await fits();
      }
      const dataset = "https://huggingface.co/datasets/google/IFEval";
      const file =
        dataset +
        "/blob/966cd89545d6b6acfd7638bc708b98261ca58e84/ifeval_input_data.jsonl";
      await page.locator("#ifeval").click();
      assert.equal(await page.evaluate(() => location.hash), "#ifeval");
      assert.equal(await link.inputValue(), file);
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py --questions " + file,
      );
      assert.match(
        await page.locator("#summary").textContent(),
        /Hugging Face/,
      );
      await copy.click();
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        await cmd.textContent(),
      );
      await fits();
      if (process.env.LUKAS_PAGE_SCREENSHOTS)
        await page.screenshot({
          path: join(
            process.env.LUKAS_PAGE_SCREENSHOTS,
            "ifeval-" + width + ".png",
          ),
          fullPage: true,
        });
      await link.fill(dataset);
      assert.equal(await page.evaluate(() => location.hash), "");
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py --inspect " + dataset,
      );
      await page.locator("#pick").click();
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py --pick-questions " + dataset,
      );
      await link.fill(dataset + "/blob/main/validation.json");
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py --questions " +
          dataset +
          "/blob/main/validation.json",
      );
      assert.equal(await page.locator("#options").isVisible(), false);
      await link.fill(
        "https://huggingface.co/datasets/internlm/WildClawBench-Harbor",
      );
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py https://github.com/InternLM/WildClawBench",
      );
      await page.locator("#project").click();
      assert.equal(await page.evaluate(() => location.hash), "#project");
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py --pick-questions https://github.com/openai/grade-school-math",
      );
      assert.ok(await page.locator("#options").isVisible());
      assert.equal(
        await cmd
          .locator(".option")
          .evaluate((node) => node.getClientRects().length),
        1,
      );
      await copy.click();
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        await cmd.textContent(),
      );
      await fits();
      if (process.env.LUKAS_PAGE_SCREENSHOTS)
        await page.screenshot({
          path: join(
            process.env.LUKAS_PAGE_SCREENSHOTS,
            "pick-" + width + ".png",
          ),
          fullPage: true,
        });
      await page.locator("#layout").click();
      assert.equal(await page.evaluate(() => location.hash), "");
      assert.match(await cmd.textContent(), /--inspect /);
      await page.locator("#example").click();
      assert.ok(await page.locator("#options").isHidden());
      assert.equal(await page.evaluate(() => location.hash), "#questions");
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py --questions https://github.com/openai/grade-school-math/blob/3101c7d5072418e28b9008a6636bde82a006892c/grade_school_math/data/test.jsonl",
      );
      assert.equal(await page.locator("#version").getAttribute("href"), null);
      if (process.env.LUKAS_PAGE_SCREENSHOTS)
        await page.screenshot({
          path: join(
            process.env.LUKAS_PAGE_SCREENSHOTS,
            "questions-" + width + ".png",
          ),
          fullPage: true,
        });
      await fits();
      assert.equal(
        await link.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
        true,
        "The complete fixed file link must be visible",
      );
      const plain =
        "https://github.com/org/public-set/blob/main/eval/test.json";
      await link.fill(plain);
      assert.equal(await page.evaluate(() => location.hash), "");
      assert.equal(
        await cmd.textContent(),
        "python3 -I -S -B prepare.py --questions " + plain,
      );
      assert.ok(
        (await page.locator("#summary").textContent()).includes("text"),
      );
      for (const [id, repo] of [
        ["swe", "TokenRhythm/claw-swe-bench"],
        ["wild", "InternLM/WildClawBench"],
        ["tau2", "sierra-research/tau2-bench"],
      ]) {
        await page.locator('[data-id="' + id + '"]').click();
        await fits();
        assert.equal(await link.inputValue(), "https://github.com/" + repo);
        assert.equal(
          await cmd.textContent(),
          "python3 -I -S -B prepare.py https://github.com/" + repo,
        );
        assert.ok(
          (await page.locator("#version").getAttribute("href")).startsWith(
            "https://github.com/" + repo + "/tree/",
          ),
        );
      }
      await link.fill(
        "https://huggingface.co/datasets/internlm/WildClawBench-Harbor",
      );
      await page.locator("#windows").click();
      assert.equal(
        await cmd.textContent(),
        "py -3 -I -S -B prepare.py https://github.com/InternLM/WildClawBench",
      );
      await copy.click();
      await page.waitForFunction(
        () => document.querySelector("#feedback").textContent === "Copied",
      );
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        await cmd.textContent(),
      );
      for (const invalid of [
        file + "?access_token=SAMPLE",
        file.replace("/blob/", "/resolve/"),
        file.replace("huggingface.co", "huggingface.co.example.net"),
        dataset + "/blob/master/input.json",
        dataset + "/blob/main/data.parquet",
        dataset.replace("datasets", "spaces"),
        dataset.replace("google/", "a:b@google/"),
        "https://github.com/test/repo/blob/main/private.json?sig=NOT-PUBLIC",
        "https://github.com/test/repo/blob/main/f.py",
        "https://github.com/test/repo/blob/main/data/../file.json",
        "https://github.com/test/repo/blob/main/.env.jsonl",
        "https://github.com/test/repo/blob/main/notes.jsonl#readme",
        "https://github.com/test/repo/blob/branch/d.json",
        "https://github.com/test/repo.git/blob/master/file.json",
        "https://github.com/test/repo/blob/main/" + "a".repeat(181) + ".jsonl",
        "https://github.com/example/proj?token=not-for-logs",
        "https://github.com/owner/example&cmd",
        "https://github.com/a/b;pwd",
        "https://github.com/u/a%0d",
        "https://github.com/test/repo.git",
        "https://github.com/a/b/tree/other",
        "https://github.com.example.com/a/b",
        "http://localhost",
        "TEST-FAKE-KEY-4232",
        "<img src=bad>",
      ]) {
        await link.fill(invalid);
        assert.equal(await copy.isDisabled(), true);
        assert.equal(await cmd.textContent(), "A valid link is required.");
        assert.equal(await page.locator("#version").getAttribute("href"), null);
      }
      await link.fill("https://github.com/example/project");
      assert.equal(
        await cmd.textContent(),
        "py -3 -I -S -B prepare.py --inspect https://github.com/example/project",
      );
      await page.locator("#pick").click();
      assert.equal(
        await cmd.textContent(),
        "py -3 -I -S -B prepare.py --pick-questions https://github.com/example/project",
      );
      assert.equal(await page.evaluate(() => location.hash), "");
      await link.fill("https://github.com/example/other");
      assert.match(await cmd.textContent(), /--inspect /);
      await page.locator("#clear").click();
      assert.equal(await link.inputValue(), "");
      assert.equal(await copy.isDisabled(), true);
      await page.locator("summary").last().click();
      for (const [id, args] of [
        ["check-starter", ["--check-starter", "../prepare.py"]],
        ["check-kit", ["--revision", revision, "--check-zip", "../" + kit]],
      ]) {
        assert.equal(
          await page.locator("#" + id).textContent(),
          ["python3", "-I", "-S", "-B", "bench/build_review.py", ...args].join(
            " ",
          ),
        );
      }
      await fits();
      assert.deepEqual(requests.slice().sort(), [
        "catalog.js",
        "index.html",
        "start.css",
        "start.js",
      ]);
      const [item] = await Promise.all([
        page.waitForEvent("download"),
        page.locator('[download="prepare.py"]').click(),
      ]);
      assert.equal(item.suggestedFilename(), "prepare.py");
      assert.ok(source.equals(await readFile(await item.path())));
      assert.equal(requests.length, 5);
      const [bundle] = await Promise.all([
        page.waitForEvent("download"),
        page.locator("#kit").click(),
      ]);
      assert.equal(bundle.suggestedFilename(), kit);
      const bytes = await readFile(await bundle.path());
      assert.equal(
        await page.locator("#kit-hash").textContent(),
        createHash("sha256").update(bytes).digest("hex"),
      );
      assert.ok(bytes.equals(await readFile(join(dest, kit))));
      for (const args of [
        ["--check-starter", await item.path()],
        ["--revision", revision, "--check-zip", await bundle.path()],
      ]) {
        const result = execFileSync(
          "python3",
          ["-I", "-S", "-B", join(directory, "build_review.py"), ...args],
          { cwd: root, encoding: "utf8" },
        );
        assert.match(result, /^MATCH [a-f0-9]{64} /);
      }
      assert.equal(requests.length, 6);
      assert.deepEqual(unexpected, []);
      console.log(
        "PASS",
        width,
        "link, platform, copy, download, private inputs, no third-party requests",
      );
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  server.close();
  await rm(root, { force: true, recursive: true });
}
