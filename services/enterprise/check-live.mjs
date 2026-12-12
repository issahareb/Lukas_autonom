import pg from "pg";
import { randomUUID, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
const url = new URL(process.env.ADMIN_DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(url.hostname));
const admin = new pg.Client({ connectionString: url.href });
const tenant = "test-" + randomUUID();
const db = tenant.replaceAll("-", "") + "_test";
url.pathname = "/" + db;
const env = {
  ...process.env,
  DATABASE_URL: url.href,
  ENTERPRISE_ISOLATED_DB: "true",
  ENTERPRISE_TENANT: tenant,
  ENTERPRISE_PUBLIC_REFERENCES: "true",
  ENTERPRISE_BOOTSTRAP_TOKEN: randomBytes(32).toString("base64url"),
  NODE_ENV: "production",
};
assert(env.ENTERPRISE_ALLOWED_MODELS);
await admin.connect();
try {
  await admin.query("CREATE DATABASE " + db);
  for (const script of ["provision", "acceptance"]) {
    const child = spawn(
      process.execPath,
      ["services/enterprise/" + script + ".mjs"],
      { env, stdio: "inherit" },
    );
    const exit = await new Promise((resolve, reject) => {
      child.on("exit", resolve);
      child.on("error", reject);
    });
    assert.equal(exit, 0, script);
  }
} finally {
  if (/^test[a-f0-9]{32}_test$/.test(db))
    await admin.query("DROP DATABASE " + db + " WITH (FORCE)");
  await admin.end();
}
