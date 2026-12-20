// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run the integration script against one new private loopback cluster.
// No pre-existing directory or database is ever stopped or removed here.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const script = fileURLToPath(new URL("run.sh", import.meta.url));
const parent = resolve(process.env.BENCH_PGDIR || tmpdir());
const portSetting = process.env.BENCH_PGPORT;
const bin = process.env.PGBIN || "/usr/lib/postgresql/16/bin";
function executable(name) {
  const full = resolve(bin, name);
  return process.env.PGBIN || existsSync(full) ? full : name;
}
async function selectPort() {
  if (portSetting) {
    if (!/^[1-9]\d{0,4}$/.test(portSetting) || +portSetting > 65535) throw Error("Invalid BENCH_PGPORT");
    return +portSetting;
  }
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((ok, fail) => probe.close((err) => (err ? fail(err) : ok())));
  return port;
}

function clusterOwner() {
  if (process.getuid?.() !== 0) return {};
  const lookup = (option) => Number(execFileSync("id", [option, "postgres"], { encoding: "utf8" }).trim());
  const uid = lookup("-u"),
    gid = lookup("-g");
  if (![uid, gid].every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error("A non-root PostgreSQL user is required");
  return { uid, gid };
}

async function run() {
  if (process.env.BENCH_DATABASE_URL) throw Error("Use run.sh for an existing test connection");
  const owner = clusterOwner();
  let port = await selectPort();
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const folder = mkdtempSync(join(realpathSync(parent), "lukas-integration-"));
  const created = lstatSync(folder);
  const data = join(folder, "data"),
    pwFile = join(folder, "pw");
  const password = randomBytes(24).toString("hex");
  let child, interrupted;
  const signals = ["SIGTERM", "SIGINT", "SIGHUP"];
  function forward(signal) {
    interrupted = signal;
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, signal);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  }
  const command = (name, args) =>
    spawnSync(executable(name), args, {
      ...owner,
      cwd: folder,
      timeout: 60000,
      stdio: "ignore",
      env: { PATH: process.env.PATH, LANG: "C", HOME: folder, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH },
    });
  const control = (...args) => command("pg_ctl", ["-D", data, "-w", "-t", "35", ...args]);
  for (const signal of signals) process.on(signal, forward);
  try {
    writeFileSync(pwFile, password + "\n", { mode: 0o600, flag: "wx" });
    if (owner.uid !== undefined) {
      chownSync(pwFile, owner.uid, owner.gid);
      chownSync(folder, owner.uid, owner.gid);
    }
    const init = command("initdb", [
      "-D",
      data,
      "-U",
      "postgres",
      "-E",
      "UTF8",
      "--locale=C",
      "--auth=scram-sha-256",
      "--pwfile=" + pwFile,
    ]);
    unlinkSync(pwFile);
    if (init.status !== 0)
      throw Error("Could not initialize PostgreSQL. Verify PGBIN and directory permissions.");
    for (let i = 0; ; i++) {
      const flags = "-h 127.0.0.1 -p " + port + " -c unix_socket_directories='' -c jit=off";
      const result = control("-o", flags, "-l", join(folder, "postgres.log"), "start");
      if (result.status === 0) break;
      if (portSetting || i >= 2 || existsSync(join(data, "postmaster.pid")))
        throw Error("PostgreSQL start failed. Check the requested port and server installation.");
      port = await selectPort();
    }
    if (interrupted) return 1;
    const url = "postgresql://postgres:" + password + "@127.0.0.1:" + port + "/postgres";
    child = spawn("bash", [script], {
      detached: true,
      stdio: "inherit",
      env: { ...process.env, BENCH_DATABASE_URL: url, BENCH_ENGINE: "postgres", BENCH_CLUSTER_PATH: data },
    });
    const [status] = await once(child, "exit");
    return interrupted ? 1 : (status ?? 1);
  } finally {
    for (const signal of signals) process.off(signal, forward);
    const current = lstatSync(folder);
    if (!current.isDirectory() || current.ino !== created.ino || current.dev !== created.dev)
      throw Error("Directory ownership changed. Leaving the test location untouched.");
    if (existsSync(join(data, "postmaster.pid")) && control("-m", "fast", "stop").status !== 0)
      throw Error("Could not confirm database shutdown. Kept " + folder);
    rmSync(folder, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await run();
} catch (error) {
  console.error("Local integration database unavailable. " + error.message);
  process.exitCode = 1;
}
