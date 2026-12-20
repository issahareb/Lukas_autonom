// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// A disposable local PGlite installation, retaining both profile and credentials.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { createServer, createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { observe, root } from "./soak-log.mjs";

const test = observe("personal", [
  "artifacts/api-server/bench/regression/personal-soak.mjs", "artifacts/api-server/dist/index.mjs",
  "scripts/start-local.mjs", "lib/db/pglite.mjs", "lib/db/deploy.mjs",
]);
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const home = await mkdtemp(join(tmpdir(), "lukas-retention-"));
const data = join(home, "temporary local data");
const keyFile = data + ".zugang/geheimnisse.json";
let child, stopped, keep, tail = "", revision = 1;

async function readIdentity() {
  const keys = JSON.parse(await readFile(keyFile, "utf8"));
  assert.equal((await stat(keyFile)).mode & 0o777, 0o600);
  for (const k of ["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL"]) {
    assert(typeof keys[k] === "string" && keys[k].length >= 32 && !tail.includes(keys[k]));
    if (keep) assert(keep[k] === keys[k], "Credential changed across restart");
  }
  keep = keys;
}

async function start() {
  const began = performance.now();
  child = spawn(process.execPath, ["scripts/start-local.mjs"], {
    cwd: root, env: {
      PATH: process.env.PATH, HOME: home, TMPDIR: home, LANG: "C.UTF-8", PORT: String(port),
      LUKAS_DATENORDNER: data, LUKAS_BACKGROUND_PAUSED: "true",
      LUKAS_AUTONOMY_ENABLED: "false", LUKAS_ROUTE_POLICY: '{"*":[]}',
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  stopped = once(child, "exit");
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", data => { tail = (tail + data).slice(-65536); });
  }
  while (performance.now() - began < 40_000) {
    assert(child.exitCode === null && child.signalCode === null, "Local process stopped during startup");
    const listening = await new Promise(resolve => {
      const probe = createConnection({ port, host: "127.0.0.1", timeout: 500 });
      const result = ok => { probe.destroy(); resolve(ok); };
      probe.once("connect", () => result(true));
      probe.once("error", () => result(false));
      probe.once("timeout", () => result(false));
    });
    if (listening) {
      await readIdentity();
      return Math.ceil(performance.now() - began);
    }
    await wait(100);
  }
  throw Error("Local process did not become ready");
}

async function stop() {
  if (!child) return;
  const wasRunning = child.exitCode === null && child.signalCode === null;
  if (wasRunning) child.kill("SIGTERM");
  const force = setTimeout(() => child.kill("SIGKILL"), 12_000);
  let code;
  try { [code] = await stopped; } finally { clearTimeout(force); child = null; }
  assert(wasRunning && code === 0, "Local process did not stop cleanly");
  await readIdentity();
}

async function call(path, auth = true, body, method = "GET") {
  const headers = { connection: "close" };
  if (auth) headers.authorization = "Bearer " + keep.LUKAS_API_TOKEN;
  if (body) headers["content-type"] = "application/json";
  const answer = await test.checked(() => fetch("http://127.0.0.1:" + port + "/api/" + path,
    { method, headers, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(10_000) }),
    !auth && path !== "healthz" ? 401 : 200);
  if (auth && path === "lukas/einrichtung") assert.equal(answer.headers.get("cache-control"), "no-store");
  return answer.json();
}
const profile = () => ({
  name: "Synthetic Café 東京 " + revision, firma: "Fictional & Co. " + revision,
  ort: "Zürich", art: "selbststaendig", ueber: "Temporary user " + revision,
});
async function update() {
  const answer = await call("lukas/profil", true, profile(), "PUT");
  assert(answer.profil?.name === profile().name && answer.profil?.firma === profile().firma);
}
async function readProfile() {
  const view = await call("lukas/einrichtung");
  assert(view.eingerichtet && view.profil?.eingerichtet);
  for (const [k, v] of Object.entries(profile())) assert.equal(view.profil[k], v);
}

try {
  const firstMs = await start();
  assert(!(await call("lukas/einrichtung")).eingerichtet);
  await update();
  await call("lukas/einrichtung/abschliessen", true, {}, "POST");
  await test.run(async (i, restart, last) => {
    let bootMs = i === 0 ? firstMs : 0;
    if (restart) {
      await stop();
      bootMs = await start();
    }
    const health = await call("healthz", false);
    const ready = await call("readyz");
    assert(health.status === "ok" && ready.status === "ok" && Number.isFinite(ready.datenbankMs));
    await call("lukas/einrichtung", false);
    await readProfile();
    if (restart && !last) {
      revision++;
      await update();
      await readProfile();
    }
    await readIdentity();
    return { revision, bootMs };
  }, stop);
} finally {
  try { await stop(); } finally { if (!child) await rm(home, { recursive: true, force: true }); }
}
