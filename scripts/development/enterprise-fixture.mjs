// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Started only by the disposable loopback fixture. Drive the real Enterprise
// process and SDK up to an unsafe sandbox response. No guest can execute.
import assert from "node:assert/strict";
import { policy, sample } from "./fixture.mjs";
const env = process.env;
assert.equal(env.ENTERPRISE_QA_CHILD, "true");
assert.equal(new URL(env.DATABASE_URL).hostname, "127.0.0.1");
assert.match(env.ENTERPRISE_QA_SCHEMA, /^isolation_[a-f0-9]{20}$/);
const { projectId, environmentId, token } = policy;
Object.assign(env, {
  LUKAS_LAB_ENABLED: "true",
  LUKAS_LAB_PROJECT_ID: projectId,
  LUKAS_LAB_ENVIRONMENT_ID: environmentId,
  LUKAS_LAB_PROJECT_TOKEN: token,
  LUKAS_LAB_SPEND_ACCOUNT: policy.account,
  LUKAS_LAB_DAILY_MICROUSD: String(policy.dailyMicros),
  LUKAS_LAB_MODEL: "local:fixture",
  LUKAS_ROUTE_POLICY: JSON.stringify({ enterprise: [["local:fixture", env.LUKAS_LOCAL_BASE_URL]] }),
});
const guest = {
  id: "wrong-network",
  environmentId,
  status: "RUNNING",
  networkIsolation: "PRIVATE",
  domains: [],
  destroyAfterIdleMinutes: 5,
};
let destroyed = false;
globalThis.WebSocket = class {
  constructor() {
    throw Error("No execution allowed in this fixture");
  }
};
globalThis.fetch = async (target, init) => {
  const request = JSON.parse(init.body);
  if (String(target) === env.LUKAS_LOCAL_BASE_URL + "/chat/completions") {
    assert.equal(request.model, "fixture");
    assert.ok(!init.body.includes(token));
    assert.equal(request.tools, undefined);
    return Response.json({
      id: "fixture",
      model: "fixture",
      usage: { prompt_tokens: 160, completion_tokens: 65 },
      choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(sample) } }],
    });
  }
  assert.equal(String(target), "https://backboard.railway.com/graphql/v2");
  assert.equal(init.headers["project-access-token"], token);
  const op = request.query.match(/(?:query|mutation) (\w+)/)[1];
  const reply = (data) => Response.json({ data });
  if (op === "LabScope")
    return reply({
      projectToken: { projectId, environmentId },
      environment: { id: environmentId, serviceInstances: { edges: [] } },
    });
  if (op === "RailwaySandboxes") return reply({ sandboxes: { edges: [] } });
  if (op === "RailwaySandboxCreate") return reply({ sandboxCreate: guest });
  if (op === "RailwaySandbox") return reply({ sandbox: destroyed ? null : guest });
  if (op === "RailwaySandboxDestroy" && request.variables.id === guest.id) {
    destroyed = true;
    return reply({ sandboxDestroy: true });
  }
  throw Error("Unexpected provider operation");
};
await import("../../services/enterprise/server.mjs");
