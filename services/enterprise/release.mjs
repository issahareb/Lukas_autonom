// Operator-only. The service has no Docker socket or path to invoke this module.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  rmdirSync,
  statSync,
} from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { parseEnv } from "node:util";
const valid = (v) => /^[0-9a-f]{40}$/.test(v);
const dbName = (v) => /^(lukas|lukas_r_[0-9a-f]{24})$/.test(v);
export const guard =
  "SELECT paused AND NOT EXISTS(SELECT FROM enterprise_jobs WHERE state='running') AND NOT EXISTS(SELECT FROM enterprise_runs WHERE status='running') AND NOT EXISTS(SELECT FROM enterprise_changes WHERE task IN ('queued','started')) FROM enterprise_control";
export function cloneSQL(src, dest) {
  if (!dbName(src) || !dbName(dest) || src === dest || dest === "lukas")
    throw Error("Invalid database");
  return "CREATE DATABASE " + dest + " TEMPLATE " + src;
}
export async function switchRelease(old, next, io) {
  if (
    !valid(old.release) ||
    !valid(next.release) ||
    !dbName(old.db) ||
    !dbName(next.db) ||
    old.release === next.release
  )
    throw Error("Invalid release");
  await io.verify(old);
  await io.verify(next);
  await io.ready(old);
  await io.stop();
  try {
    await io.ready(old);
    if (next.restore) {
      if (!dbName(next.restore) || next.restore === old.db)
        throw Error("Invalid recovery point");
      await io.ready({ db: next.restore });
      await io.compareAccess(old.db, next.restore);
    }
    await io.clone(next.restore || old.db, next.db);
    await io.start(next);
    await io.health(next);
    await io.save(next, old);
  } catch (e) {
    await io.stop();
    await io.start(old);
    await io.health(old);
    throw e;
  }
}
async function main() {
  process.chdir(fileURLToPath(new URL(".", import.meta.url)));
  const [project, approved, mode] = process.argv.slice(2);
  if (!/^[a-z0-9][a-z0-9_-]{1,60}$/.test(project || "") || !valid(approved))
    throw Error("Specify Compose project and approved 40-character revision");
  if (statSync(".env").mode & 0o077) throw Error("Private .env required");
  const raw = readFileSync(".env", "utf8");
  const conf = parseEnv(raw);
  const old = {
    release: conf.ENTERPRISE_RELEASE,
    db: conf.ENTERPRISE_DB_NAME || "lukas",
  };
  const next = {
    release: approved,
    db: "lukas_r_" + randomBytes(12).toString("hex"),
  };
  if (mode !== undefined) {
    if (
      mode !== "--restore-previous-data" ||
      conf.ENTERPRISE_PREVIOUS_RELEASE !== approved ||
      !dbName(conf.ENTERPRISE_PREVIOUS_DB)
    )
      throw Error("Previous release and data confirmation required");
    next.restore = conf.ENTERPRISE_PREVIOUS_DB;
  }
  const port = Number(conf.LOCAL_PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid local port");
  function docker(args, slot = old) {
    const r = spawnSync("docker", args, {
      timeout: 240000,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ENTERPRISE_RELEASE: slot.release,
        ENTERPRISE_DB_NAME: slot.db,
      },
    });
    if (r.status !== 0) throw Error("Docker operation failed: " + args[0]);
    return r.stdout.trim();
  }
  const compose = (args, slot) =>
    docker(["compose", "-p", project, "-f", "compose.yaml", ...args], slot);
  const sql = (db, query) =>
    compose([
      "exec",
      "-T",
      "db",
      "psql",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-At",
      "-U",
      "postgres",
      "-d",
      db,
      "-c",
      query,
    ]);
  const io = {
    verify(s) {
      const rev = docker([
        "image",
        "inspect",
        "--format",
        '{{index .Config.Labels "org.opencontainers.image.revision"}}',
        "lukas-enterprise:" + s.release,
      ]);
      if (rev !== s.release) throw Error("Wrong image revision");
    },
    ready(s) {
      if (sql(s.db, guard) !== "t")
        throw Error("Pause queue and finish all jobs before upgrading");
    },
    compareAccess(current, prior) {
      for (const table of [
        "enterprise_users",
        "enterprise_sessions",
        "enterprise_workspace",
        "enterprise_jobs",
        "enterprise_policy",
        "enterprise_agents",
        "enterprise_login",
        "enterprise_drafts",
        "enterprise_requests",
        "enterprise_docs",
        "enterprise_slack_receipts",
      ]) {
        const fingerprint =
          "SELECT md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text),'')) FROM " +
          table +
          " t";
        if (sql(current, fingerprint) !== sql(prior, fingerprint))
          throw Error("Access or job state changed. Reconcile offline first.");
      }
    },
    stop() {
      compose(["stop", "-t", "90", "runtime"]);
    },
    clone(src, dest) {
      sql("postgres", cloneSQL(src, dest));
    },
    start(s) {
      compose(
        ["up", "--no-deps", "--no-build", "--force-recreate", "-d", "runtime"],
        s,
      );
    },
    async health(s) {
      for (let i = 0; i < 60; i++) {
        const h = await fetch("http://127.0.0.1:" + port + "/health", {
          signal: AbortSignal.timeout(2000),
          redirect: "error",
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        if (h?.ok === true && h.release === s.release && h.configuredModels > 0)
          return;
        await wait(1500);
      }
      throw Error("Runtime unavailable or wrong revision");
    },
    save(s, previous) {
      if (readFileSync(".env", "utf8") !== raw)
        throw Error("Operator configuration changed");
      const data = raw.replace(
        /^(?:export\s+)?(?:ENTERPRISE_RELEASE|ENTERPRISE_DB_NAME|ENTERPRISE_PREVIOUS_RELEASE|ENTERPRISE_PREVIOUS_DB)\s*=.*$/gm,
        "",
      );
      const temp = ".env." + s.db;
      writeFileSync(
        temp,
        data +
          "\nENTERPRISE_RELEASE=" +
          s.release +
          "\nENTERPRISE_DB_NAME=" +
          s.db +
          "\nENTERPRISE_PREVIOUS_RELEASE=" +
          previous.release +
          "\nENTERPRISE_PREVIOUS_DB=" +
          previous.db +
          "\n",
        { flag: "wx", mode: 0o600, flush: true },
      );
      renameSync(temp, ".env");
    },
  };
  mkdirSync(".release-lock", { mode: 0o700 });
  try {
    await io.health(old);
    await switchRelease(old, next, io);
    console.log(
      "Release verified. Review the system before resuming the queue.",
    );
  } finally {
    rmdirSync(".release-lock");
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main();
