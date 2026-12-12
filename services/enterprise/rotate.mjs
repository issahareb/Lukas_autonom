// Operator supplies a fresh secret via the environment. No output of the value.
import pg from "pg";
import { createHash } from "node:crypto";
import { sso } from "./identity.mjs";
const {
  ENTERPRISE_BOOTSTRAP_TOKEN: code,
  DATABASE_URL,
  ENTERPRISE_TENANT: tenant,
} = process.env;
if (
  sso ||
  process.env.ENTERPRISE_ISOLATED_DB !== "true" ||
  !DATABASE_URL ||
  !tenant ||
  !code ||
  code.length < 32
)
  throw Error("Invalid rotation context");
const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const result = await client.query(
    `UPDATE enterprise_users SET token_hash=$1,issued_at=now(),activated_at=null
  WHERE id='owner' AND active AND token_hash<>$1 AND EXISTS(SELECT FROM enterprise_workspace WHERE tenant=$2 AND expires>now())`,
    [createHash("sha256").update(code).digest("hex"), tenant],
  );
  if (result.rowCount !== 1) throw Error("Owner rotation refused");
  await client.query("DELETE FROM enterprise_sessions WHERE user_id='owner'");
  await client.query(
    "INSERT INTO enterprise_events(user_id,agent,event) VALUES('owner','admin','bootstrap_rotated')",
  );
  await client.query("COMMIT");
} finally {
  await client.end();
}
