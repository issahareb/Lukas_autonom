// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Launch only the trusted starter from a fixed, synthetic export. Exercise its
// local HTTP contract and reopen the database in a second Node process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { archive } from "../../lib/lukas-core/src/development/project.ts";
import { cartWithRecords, sampleImage } from "./fixture.mjs";

test(
  "the approved local starter persists records, restricts local HTTP access and ships a verifiable manifest",
  { timeout: 20_000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "lukas-records-"));
    const files = unzipSync(
      archive(
        {
          project: cartWithRecords,
          image: sampleImage,
          revision: "fixture",
          screenshots: Array(4).fill("/9j/2Q=="),
        },
        "Coffee",
        undefined,
        "sqlite",
      ),
    );
    let child;
    async function stop() {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    t.after(async () => {
      await stop();
      await rm(dir, { recursive: true, force: true });
    });
    const manifest = JSON.parse(Buffer.from(files["checks.json"]).toString());
    for (const name of ["index.html", "style.css", "app.js", "server.cjs"]) {
      assert.equal(createHash("sha256").update(files[name]).digest("hex"), manifest.sha256[name]);
      await writeFile(join(dir, name), files[name]);
    }
    async function start() {
      child = spawn(process.execPath, ["server.cjs"], { cwd: dir, stdio: ["ignore", "pipe", "ignore"], env: {} });
      const output = await Promise.race([
        once(child.stdout, "data").then(([bytes]) => bytes.toString().trim()),
        once(child, "exit").then(() => {
          throw Error("The starter stopped");
        }),
      ]);
      assert.match(output, /^Local prototype http:\/\/127\.0\.0\.1:\d+\/$/);
      return new URL(output.split(" ").at(-1)).origin;
    }
    let base = await start();
    const url = "/api/records";
    const list = async () => (await fetch(base + url)).json();
    const save = (data, origin = base, method = "POST", path = url) =>
      fetch(base + path, {
        method,
        headers: { "content-type": "application/json", origin },
        body: data && JSON.stringify(data),
      });
    const row = { title: "Morning coffee", value: "1 bag in cart" };
    assert.deepEqual(await list(), []);
    assert.equal((await fetch(base + "/")).status, 200);
    assert.equal((await fetch(base + "/server.cjs")).status, 404);
    assert.equal((await fetch(base + "/prototype.sqlite")).status, 404);
    assert.equal((await save(row, "https://outside.invalid")).status, 403);
    assert.equal((await save({ ...row, other: true })).status, 400);
    assert.equal((await save(row)).status, 201);
    await stop();
    base = await start();
    assert.deepEqual(await list(), [{ id: 1, ...row }]);
    const next = { ...row, value: "2 bags" };
    assert.equal((await save(next, base, "PUT", url + "/1")).status, 200);
    assert.deepEqual(await list(), [{ id: 1, ...next }]);
    assert.equal((await save(null, base, "DELETE", url + "/1")).status, 200);
    assert.deepEqual(await list(), []);
  },
);
