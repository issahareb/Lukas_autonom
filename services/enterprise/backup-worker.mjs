// Run from a separate operator account on the DB host. No shell, browser,
// model credentials or user-provided arguments are required.
import pg from "pg";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const env = process.env,
  url = new URL(env.DATABASE_URL);
if (
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  env.ENTERPRISE_ISOLATED_DB !== "true" ||
  !env.ENTERPRISE_TENANT ||
  !env.ENTERPRISE_BACKUP_DIR ||
  !/^[a-f0-9]{64}$/i.test(env.ENTERPRISE_BACKUP_KEY || "")
)
  throw Error("Local backup service not configured");
const client = new pg.Client({ connectionString: url.href });
await client.connect();
try {
  const { rowCount } = await client.query(
    "SELECT FROM enterprise_workspace WHERE tenant=$1 AND revision=5 AND expires>now()",
    [env.ENTERPRISE_TENANT],
  );
  if (!rowCount) throw Error("Workspace inactive");
  await client.query("UPDATE enterprise_control SET backup_seen=now()");
  await client.query(
    "UPDATE enterprise_changes SET task='expired' WHERE task='queued' AND applied<now()-interval '10 minutes'",
  );
  const {
    rows: [job],
  } =
    await client.query(`UPDATE enterprise_changes SET task='started' WHERE id=(
 SELECT c.id FROM enterprise_changes c JOIN enterprise_users u ON u.id=c.owner_id
 JOIN enterprise_sessions s ON s.user_id=c.owner_id AND s.digest=c.session_digest
 WHERE c.task='queued' AND c.applied IS NOT NULL AND c.applied>=now()-interval '10 minutes' AND u.active AND u.role='owner'
 AND u.expires_at>now() AND s.expires>now() AND c.payload->>'action' IN ('backup','drill')
 ORDER BY c.applied LIMIT 1 FOR UPDATE OF c SKIP LOCKED) RETURNING id,payload`);
  if (job) {
    const { action, snapshot } = job.payload;
    const args = action === "backup" ? ["create"] : ["drill", snapshot];
    if (
      action === "drill" &&
      !(typeof snapshot === "string" && /^[a-f0-9-]{36}$/.test(snapshot))
    )
      throw Error("Invalid archive ID");
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./backup.mjs", import.meta.url)), ...args],
      { timeout: 420000, stdio: "ignore" },
    );
    const outcome =
      result.status === 0
        ? "done"
        : result.error || result.signal
          ? "uncertain"
          : "failed";
    await client.query("UPDATE enterprise_changes SET task=$2 WHERE id=$1", [
      job.id,
      outcome,
    ]);
    if (outcome !== "done") process.exitCode = 1;
  }
} finally {
  await client.end();
}
