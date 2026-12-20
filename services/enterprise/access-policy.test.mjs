// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
process.env.ENTERPRISE_PLUGIN_KEY = "a".repeat(64);
process.env.ENTERPRISE_ENABLED_PLUGINS = "none";
process.env.ENTERPRISE_KEY_PROVIDERS = "google";
process.env.SLACK_TEAM_ID = "fixture";
process.env.SLACK_SIGNING_SECRET = "fixture";
process.env.ENTERPRISE_BOT_CLIENT = process.env.ENTERPRISE_BOT_SECRET =
  process.env.ENTERPRISE_ENTRA_TENANT = process.env.ENTERPRISE_TEAMS_USERS = "fixture";
const { pluginStore } = await import("./plugins.mjs");
const { teams } = await import("./teams.mjs");
const { catalogs } = await import("./models.mjs");
const { workspace } = await import("./workspace.mjs");
const { providerHelp } = await import("@workspace/lukas-core/model/provider-help");
assert.equal(teams, false);
const owner = { id: "owner", role: "owner", agents: ["knowledge", "mail", "meeting", "project", "mcp"] };
const plugins = pluginStore(async sql => {
  assert.doesNotMatch(sql, /SELECT secret/);
  return { rows: [{ kind: "mail", verified_at: new Date() }, { kind: "mcp" }] };
});
const links = await plugins.view(owner);
for (const kind of ["mail", "slack", "meeting", "project", "mcp"]) {
  assert.equal(links[kind].blocked, true);
  assert.equal(links[kind].configured, kind === "mcp");
  assert.deepEqual(await plugins.config("owner", kind), {});
}
assert.equal(links.mcp.local, true);
const json = (_, status, data) => ({ status, data });
const body = async req => JSON.stringify(req);
const ui = workspace({ plugins, body, json });
for (const action of ["test", "connect"]) {
  const result = await ui.handle("/api/plugin", { action, kind: "mail" }, null, owner);
  assert.equal(result.status, 403);
}
const q = async sql => ({ rows: sql.includes("SELECT m AS model") ?
  [{model: "openai:gpt-test"}, {model: "google:gemini-test"}] : [] });
const registry = await catalogs({ q, models: [], body, json, providerHelp });
assert.deepEqual((await registry.view(owner)).keyProviders, ["google"]);
assert.deepEqual(await registry.choices(owner.id), ["own:google:gemini-test"]);
await assert.rejects(registry.credential(owner.id, "own:openai:gpt-test"), /disabled/);
let calls = 0;
globalThis.fetch = async () => {
  calls++;
  return Response.json({ error: {code: "insufficient_quota", message: "private-fixture"} }, {status: 429});
};
for (const action of ["connect", "refresh", "approve"]) {
  const result = await registry.handle({ action, provider: "openai" }, null, owner);
  assert.equal(result.status, 403);
}
assert.equal(calls, 0);
const quota = await registry.handle({ action: "connect", provider: "google", secret: "not-an-actual-api-key" }, null, owner);
assert.equal(quota.status, 422);
assert.match(quota.data.error, /Kontingent/);
assert.doesNotMatch(quota.data.error, /private-fixture/);
assert.equal(calls, 1);
assert.match(providerHelp(new Error("Anthropic 400: Your credit balance is too low")), /Guthaben/);
assert.match(providerHelp({status: 429, code: "insufficient_quota"}), /Kontingent/);
assert.match(providerHelp({status: 429}), /Anfragelimit/);
process.env.ENTERPRISE_ENABLED_PLUGINS = "mail,teams";
const selected = await import("./access-policy.mjs?selected");
assert.equal(selected.pluginEnabled("mail"), true);
assert.equal(selected.pluginEnabled("teams"), true);
assert.equal(selected.pluginEnabled("slack"), false);
process.env.ENTERPRISE_ENABLED_PLUGINS = "unknown";
await assert.rejects(import("./access-policy.mjs?invalid"), /Invalid ENTERPRISE_ENABLED_PLUGINS/);
console.log("PASS enterprise plug-in and key restrictions, local lookup, provider diagnostics");
