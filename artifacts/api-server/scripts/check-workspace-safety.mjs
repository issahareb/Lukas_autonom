// SPDX-License-Identifier: AGPL-3.0-only
import { buildSync } from "esbuild";
import assert from "node:assert/strict";
const { outputFiles } = buildSync({
  entryPoints: ["src/lib/workspace-safety.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { protectWorkspaceText: mask, workspaceChecks: guide } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64")
);
const marker = "synthetic-only-for-local-checking";
delete process.env.LUKAS_ISOLATED_WORKSPACE;
assert.equal(mask("sk-" + marker), "sk-" + marker);
assert.equal(guide("calendar"), "");
process.env.LUKAS_ISOLATED_WORKSPACE = "workspace";
for (const value of [
  "sk-" + marker,
  "ghp_" + marker,
  "Authorization: Bearer " + marker,
  "export SERVICE_API_KEY=" + marker,
  "https://demo:" + marker + "@example.invalid",
  JSON.stringify({ password: marker }),
  "client-secret = '" + marker + " extra'",
  "-----BEGIN PRIVATE KEY-----\n" + marker + "\n-----END PRIVATE KEY-----",
]) {
  const result = mask(value);
  assert(!result.includes(marker));
  assert(result.includes("REDACTED"));
}
for (const plain of [
  "a calendar invitation",
  "api_key = process.env.KEY",
  "password = os.getenv('PASS')",
  "task-7",
  '[exit 0]\n{"count":0}',
])
  assert.equal(mask(plain), plain);
assert.equal(JSON.parse(mask(JSON.stringify({ password: marker }))).password, "[REDACTED]");
assert.match(guide("schedule a meeting"), /daily limits/);
assert.match(guide("搜索"), /search attempts/);
assert.match(guide("Entwurf"), /drafts/);
assert.match(guide("solve image"), /coordinates/);
assert.doesNotMatch(guide("hello\n\nAvailable skills inside the container. calendar"), /daily limits/);
assert.doesNotMatch(guide(marker), new RegExp(marker));
console.log("PASS private workspace masking, ordinary workspace compatibility, scoped checks");
