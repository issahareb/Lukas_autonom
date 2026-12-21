// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Manual offline endurance check. No credential forwarding to the personal app.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdirSync, openSync, closeSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { withCapacity } from "./soak-capacity.mjs";
import { withPostgres } from "./postgres.mjs";
import { seal } from "./soak-review.mjs";
import { seconds, verifySoak, root } from "./soak-log.mjs";
import { verifyLog } from "../../../../services/enterprise/isolation-evidence.mjs";

assert(process.argv.length === 3, "Supply one unused evidence directory");
const out = resolve(process.argv[2]);
const prefix = "artifacts/api-server/bench/regression/";
const results = {};
const hashes = {};
const runId = randomUUID();
const clean = { PATH: process.env.PATH, LANG: "C.UTF-8", TZ: "UTC", SOAK_SECONDS: String(seconds), SOAK_RUN_ID: runId };
if (process.env.TMPDIR) clean.TMPDIR = process.env.TMPDIR;
const controller = new AbortController();
const { signal } = controller;
const stop = reason => controller.abort(reason);
process.once("SIGINT", () => stop(new Error("Interrupted")));
process.once("SIGTERM", () => stop(new Error("Terminated")));

async function run(kind, path, extra = {}) {
  signal.throwIfAborted();
  const name = kind + ".jsonl";
  const dest = join(out, name);
  const fd = openSync(dest, "wx", 0o600);
  try {
    const child = spawn(process.execPath, [path], {
      env: { ...clean, ...extra }, cwd: root, stdio: ["ignore", fd, "pipe", "ipc"],
    });
    let text = "";
    child.stderr.on("data", data => { text = (text + data).slice(-4096); });
    const interrupt = () => {
      if (child.connected) child.send("stop", () => {});
    };
    signal.addEventListener("abort", interrupt, { once: true });
    const [exit, cause] = await once(child, "exit").finally(() => signal.removeEventListener("abort", interrupt));
    signal.throwIfAborted();
    if (exit !== 0 || cause) {
      // Surface source locations only. A child might include a database URL in an exception.
      const places = text.match(/[\w-]+\.m?js:\d+:\d+/g) ?? [];
      throw Error(kind + " stopped " + String(cause || exit) + " at " + places.join(", "));
    }
  } finally { closeSync(fd); }
  const bytes = readFileSync(dest);
  const lines = bytes.toString("utf8").trim().split("\n").map(line => JSON.parse(line));
  const result = kind === "documents"
    ? verifyLog(bytes.toString("utf8"), seconds)
    : verifySoak(lines, seconds, kind);
  assert(result && lines.at(-1).status === "passed");
  results[kind] = lines.at(-1);
  hashes[name] = createHash("sha256").update(bytes).digest("hex");
  console.log("Verified", kind, results[kind].requests, "HTTP responses");
}

await withCapacity(async confirm => {
  mkdirSync(out, { mode: 0o700 });
  const started = new Date().toISOString();
  await Promise.allSettled([
    run("personal", prefix + "personal-soak.mjs"),
    run("roles", prefix + "role-soak.mjs", { ADMIN_DATABASE_URL: process.env.ADMIN_DATABASE_URL }),
    withPostgres((_, url) => run("documents", "services/enterprise/isolation.test.mjs",
      { DATABASE_URL: url, ENTERPRISE_TEST_SECONDS: String(seconds) }), { migrate: false }),
  ].map(task => task.catch(stop)));
  signal.throwIfAborted();
  await confirm();
  signal.throwIfAborted();
  const total = field => Object.values(results).reduce((sum, r) => sum + r[field], 0);
  const summary = { runId, started, ended: new Date().toISOString(), seconds, observations: results, hashes,
    requests: total("requests"), denied: total("denied"), restarted: total("restarted") };
  seal(out, summary);
  console.log(JSON.stringify(summary));
}, stop);
