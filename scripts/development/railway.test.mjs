// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPolicy, enterpriseDeveloper } from "../../lib/lukas-core/src/development/policy.ts";
import { readProject, digest } from "../../lib/lukas-core/src/development/project.ts";
import { railwayProvider, railwayCommandProvider } from "../../lib/lukas-core/src/development/railway.ts";
import { BUILD, CHECK, DOCKERFILE, RUNNER, parseVerdict } from "../../lib/lukas-core/src/development/runner.ts";
import { policy, sample, sampleImage } from "./fixture.mjs";

const { token, projectId, environmentId } = policy;
const scope = async () =>
  Response.json({
    data: {
      projectToken: { projectId, environmentId },
      environment: { id: environmentId, serviceInstances: { edges: [] } },
    },
  });
const signal = AbortSignal.timeout(90_000);
const info = {
  id: "guest",
  environmentId,
  status: "RUNNING",
  networkIsolation: "ISOLATED",
  domains: [],
  destroyAfterIdleMinutes: 5,
};

test("default off, separate environment and project, explicit route, spend account and quota", () => {
  const valid = {
    LUKAS_LAB_ENABLED: "true",
    LUKAS_LAB_PROJECT_ID: projectId,
    LUKAS_LAB_ENVIRONMENT_ID: environmentId,
    LUKAS_LAB_PROJECT_TOKEN: token,
    LUKAS_LAB_DAILY_MICROUSD: "240000",
    LUKAS_LAB_MODEL: "local:fixture",
    LUKAS_SPEND_ACCOUNT: "lab",
  };
  assert.equal(readPolicy({}), null);
  assert.equal(readPolicy(valid).environmentId, environmentId);
  for (const key of Object.keys(valid)) assert.equal(readPolicy({ ...valid, [key]: "" }), null);
  for (const bad of [
    { RAILWAY_PROJECT_ID: projectId },
    { RAILWAY_ENVIRONMENT_ID: environmentId },
    { RAILWAY_TOKEN: token },
    { RAILWAY_API_TOKEN: token },
    { LUKAS_LAB_MODEL: "unrestricted" },
    { LUKAS_LAB_DAILY_MICROUSD: "0" },
    { LUKAS_LAB_DAILY_MICROUSD: "1e10" },
  ])
    assert.equal(readPolicy({ ...valid, ...bad }), null);
  const scoped = { ...valid, LUKAS_SPEND_ACCOUNT: undefined, LUKAS_LAB_SPEND_ACCOUNT: "only-lab" };
  assert.equal(readPolicy(scoped).account, "only-lab");
  assert.equal(readPolicy({ ...scoped, LUKAS_SPEND_ACCOUNT: "other" }), null);
  const employee = { id: "user", role: "employee", active: true, trial: false };
  assert.equal(enterpriseDeveloper(employee, ""), false);
  assert.equal(enterpriseDeveloper({ ...employee, role: "admin" }, ""), false);
  assert.equal(enterpriseDeveloper(employee, "user2, user"), true);
  assert.equal(enterpriseDeveloper({ ...employee, active: false }, "user"), false);
  assert.equal(enterpriseDeveloper({ ...employee, trial: true }, "user"), false);
  assert.equal(enterpriseDeveloper({ ...employee, role: "owner" }, ""), true);
});

test("real SDK serializes only approved provisioning options and confirms destruction by a second lookup", async () => {
  const operations = [];
  let gone = false;
  const provider = railwayProvider(policy, undefined, async (url, init) => {
    assert.equal(url, "https://backboard.railway.com/graphql/v2");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["project-access-token"], token);
    assert.ok(!init.headers.authorization);
    const { query, variables } = JSON.parse(init.body);
    const op = query.match(/(?:query|mutation) (\w+)/)[1];
    operations.push(op);
    if (op === "LabScope") {
      if (!operations.includes("RailwaySandboxCreate")) {
        assert.match(query, /serviceInstances/);
        assert.equal(variables.id, environmentId);
      } else assert.doesNotMatch(query, /serviceInstances/);
      return scope();
    }
    const reply = (data) => Response.json({ data });
    if (op === "RailwaySandboxes") {
      assert.equal(variables.environmentId, environmentId);
      return reply({ sandboxes: { edges: [] } });
    }
    if (op === "RailwaySandboxCreate") {
      assert.deepEqual(variables.input, {
        environmentId,
        resources: { cpu: 1, memoryGB: 2 },
        networkIsolation: "ISOLATED",
        destroyAfterIdleMinutes: 5,
      });
      return reply({ sandboxCreate: info });
    }
    assert.equal(variables.id, info.id);
    assert.equal(variables.environmentId, environmentId);
    if (op === "RailwaySandbox") return reply({ sandbox: gone ? null : info });
    if (op === "RailwaySandboxDestroy") {
      gone = true;
      return reply({ sandboxDestroy: true });
    }
    throw Error("Unexpected operation " + op);
  });
  await provider.preflight(signal);
  const guest = await provider.create();
  await provider.destroy(guest.id);
  assert.deepEqual(operations, [
    "LabScope",
    "RailwaySandboxes",
    "RailwaySandboxCreate",
    "LabScope",
    "RailwaySandbox",
    "RailwaySandboxDestroy",
    "RailwaySandbox",
  ]);
});

test("do not provision or delete outside the configured project token scope", async () => {
  const provider = railwayProvider(
    policy,
    () => {
      throw Error("Must not load");
    },
    async () => Response.json({ data: { projectToken: { projectId: "other", environmentId } } }),
  );
  await assert.rejects(provider.preflight(signal), /railway-scope/);
  await assert.rejects(provider.destroy("guest"), /railway-scope/);
});

function fixedTransport(changes = {}) {
  const calls = [],
    writes = new Map();
  const box = {
    ...info,
    files: {
      write: async (name, value, options) => {
        assert.equal(options.mode, 0o600);
        writes.set(name, value);
        calls.push(name);
      },
    },
    async exec(command, options) {
      calls.push(command);
      assert.ok(options.timeoutSec && options.maxOutputBytes && options.signal);
      const stdout =
        command === BUILD
          ? sampleImage
          : JSON.stringify({
              passed: false,
              input: digest(writes.get("/tmp/lukas-input.json")),
              reason: "interaction",
            });
      return { stdout, exitCode: 0, timedOut: false, truncated: false };
    },
    ...changes,
  };
  return {
    calls,
    writes,
    provider: railwayProvider(policy, async () => ({ Sandbox: { create: async () => box } }), scope),
  };
}

test("project contents reach only the fixed input file, never a shell or the build context", async () => {
  const { calls, writes, provider } = fixedTransport();
  const guest = await provider.create();
  assert.equal(await guest.prepare(signal), sampleImage);
  const check = "A literal $(not-a-command) and 'quoted' text";
  assert.deepEqual(await guest.verify(sample, check, signal), { passed: false, reason: "interaction" });
  assert.deepEqual(calls, [
    "/tmp/lukas-runner/Dockerfile",
    "/tmp/lukas-runner/check.cjs",
    BUILD,
    "/tmp/lukas-input.json",
    CHECK,
  ]);
  assert.equal(writes.get(calls[0]), DOCKERFILE);
  assert.equal(writes.get(calls[1]), RUNNER);
  assert.equal(JSON.parse(writes.get(calls[3])).check, check);
  for (const data of [...calls, ...writes.values()]) assert.ok(!data.includes(token));
  for (const flag of [
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user=1000:1000",
    "--pull=never",
    "--pids-limit=",
    "--memory=",
  ])
    assert.ok(CHECK.includes(flag));
  assert.doesNotMatch(CHECK, /--privileged|--mount|--volume|docker\.sock/);
});

test("reject weaker guest guarantees, external domains or incomplete output", async () => {
  for (const invalid of [
    { networkIsolation: "PRIVATE" },
    { domains: ["public"] },
    { status: "FAILED" },
    { environmentId: "other" },
    { destroyAfterIdleMinutes: null },
    { image: "custom" },
    { sleepAfterIdleMinutes: 2 },
  ]) {
    const { calls, provider } = fixedTransport(invalid);
    const guest = await provider.create();
    await assert.rejects(guest.prepare(signal), /unsafe-sandbox/);
    assert.deepEqual(calls, []);
  }
  const guest = await fixedTransport({
    exec: async () => ({ stdout: sampleImage, truncated: true, exitCode: 0 }),
  }).provider.create();
  await assert.rejects(guest.prepare(signal), /runner-unavailable/);
  assert.throws(() => parseVerdict(JSON.stringify({ passed: true, input: "old", screenshots: [] }), "current"));
  assert.throws(() =>
    parseVerdict(
      JSON.stringify({ passed: true, input: digest("current"), screenshots: ["<script>", "url"] }),
      "current",
    ),
  );
});

test("model output is a closed data format, with bounded steps and no active host markup", () => {
  assert.deepEqual(readProject(JSON.stringify(sample)), sample);
  for (const bad of [
    { body: "<script>hi</script>" },
    { body: '<img onerror="x">' },
    { body: '<iframe src="https://blocked.invalid/"></iframe>' },
    { body: '<base href="/">' },
    { steps: [] },
    {
      steps: [
        { action: "click", id: "a", value: "" },
        { action: "expect", id: "div > *", value: "x" },
      ],
    },
    { steps: sample.steps.concat(sample.steps, sample.steps, sample.steps) },
    { title: "x".repeat(100) },
    { js: "sk-" + "test".repeat(10) },
    { shell: "not supported" },
  ]) {
    assert.throws(() => readProject(JSON.stringify({ ...sample, ...bad })));
  }
  assert.throws(() => readProject('{"title":"duplicate",' + JSON.stringify(sample).slice(1)));
});

test("verify the actual environment has no service instances before exposing any synthetic data", async () => {
  for (const [environment, code] of [
    [{ id: environmentId, serviceInstances: { edges: [{ node: { id: "live" } }] } }, /environment-in-use/],
    [{ id: environmentId }, /railway-scope/],
    [{ id: "other", serviceInstances: { edges: [] } }, /railway-scope/],
  ]) {
    const provider = railwayProvider(
      policy,
      () => {
        throw Error("Must not load");
      },
      async () => Response.json({ data: { projectToken: { projectId, environmentId }, environment } }),
    );
    await assert.rejects(provider.preflight(signal), code);
  }
});

test("railway command input cannot alter the outer shell and unexpected guest settings block execution", async () => {
  const script = "printf '%s' 'spaces & $(example)'";
  let writes = 0, executions = 0;
  const box = {
    ...info,
    files:{write:async (path, body, options) => {
      assert.equal(path,"/tmp/lukas-command.sh");
      assert.equal(body,script);
      assert.equal(options.mode,0o600);
      writes++;
    }},
    exec:async (outer, options) => {
      assert.ok(!outer.includes(script));
      assert.ok(!outer.includes(token));
      for (const flag of ["--network=none","--user=65534:65534","--read-only","--cap-drop=ALL","--security-opt=no-new-privileges","--rm","@sha256:"]) {
        assert.ok(outer.includes(flag));
      }
      assert.equal(options.timeoutSec,30);
      executions++;
      return {exitCode:0,stdout:"synthetic",stderr:""};
    },
  };
  const loader = async () => ({ Sandbox:{
    list:async () => [],
    create:async options => {
      assert.equal(options.networkIsolation,"ISOLATED");
      assert.equal(options.destroyAfterIdleMinutes,5);
      assert.equal(options.environmentId,environmentId);
      assert.deepEqual(options.resources,{cpu:1,memoryGB:2});
      return box;
    },
  }});
  const provider = railwayCommandProvider(policy, loader, scope);
  await provider.preflight(signal);
  const guest = await provider.create();
  assert.equal((await guest.run(script, 30, signal)).stdout,"synthetic");
  for (const bad of [{networkIsolation:"PUBLIC"},{environmentId:"other"},{domains:["foreign"]},{status:"SLEEPING"},{destroyAfterIdleMinutes:0}]) {
    Object.assign(box, info, bad);
    await assert.rejects(guest.run(script, 30, signal));
  }
  assert.equal(writes,1);
  assert.equal(executions,1);
});
