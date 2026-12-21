// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Start only the built server against a temporary PGlite cluster.
import { startPglite } from "../lib/db/pglite.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
const home = await mkdtemp(join(tmpdir(), "lukas-pglite-"));
const dir = join(home, "Lukas #1 – Süd 100% & co");
const file = dir + ".zugang/geheimnisse.json";
async function check(previous) {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const child = spawn(process.execPath, ["scripts/start-local.mjs", ...(previous ? ["--embedded"] : [])], {
    env: {
      HOME: home,
      PATH: process.env.PATH,
      ...(previous ? { LUKAS_PGLITE_DIR: dir } : { LUKAS_DATENORDNER: dir }),
      PORT: String(port),
      LUKAS_BACKGROUND_PAUSED: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const done = once(child, "exit");
  let log = "";
  for (const s of [child.stdout, child.stderr])
    s.on("data", (b) => {
      log += b;
    });
  try {
    const base = "http://127.0.0.1:" + port;
    let ready = false;
    for (let i = 0; i < 180; i++) {
      if (child.exitCode !== null)
        throw Error("Local server exited: " + child.exitCode);
      try {
        if (
          (
            await fetch(base + "/api/healthz", {
              signal: AbortSignal.timeout(1000),
            })
          ).ok
        ) {
          ready = true;
          break;
        }
      } catch {}
      await wait(250);
    }
    assert.ok(ready, "Local startup failed");
    await assert.rejects(startPglite({ directory: dir }), /already in use/);
    const keys = JSON.parse(await readFile(file, "utf8"));
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    for (const k of ["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL"]) {
      assert.ok(keys[k]?.length >= 32 && !log.includes(keys[k]));
      if (previous)
        assert.ok(previous[k] === keys[k], "Secret changed after restart");
    }
    const api = base + "/api/lukas/einrichtung";
    assert.equal((await fetch(api)).status, 401);
    const r = await fetch(api, {
      headers: { authorization: "Bearer " + keys.LUKAS_API_TOKEN },
    });
    assert.equal(r.status, 200);
    await r.json();
    return keys;
  } finally {
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 15000);
    try {
      const [code] = await done;
      assert.equal(code, 0, "Local API did not stop cleanly");
      await assert.rejects(stat(dir + ".sperre"), { code: "ENOENT" });
    } finally { clearTimeout(force); }
  }
}
try {
  const keys = await check();
  await check(keys);
  console.log(
    "PASS local startup, private API, credential permissions and persistence across restart",
  );
} finally {
  await rm(home, { recursive: true, force: true });
}
