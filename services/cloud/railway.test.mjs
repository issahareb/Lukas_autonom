// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkRailway, command } from "./check-railway.mjs";

const settings = () => ({
  config: {
    build: { builder: "DOCKERFILE", dockerfilePath: "services/cloud/Dockerfile" },
    deploy: { startCommand: "node services/cloud/dist/server.mjs", healthcheckPath: "/api/healthz" },
  },
  staged: { config: {} },
});

test("Railway custom start matches the unprivileged Cloud image command", () => {
  checkRailway(settings());
  const dockerfile = readFileSync(new URL("./Dockerfile", import.meta.url), "utf8");
  const last = instruction => dockerfile.match(new RegExp("^" + instruction + " +.+$", "gmi"))?.at(-1);
  assert.equal(last("USER"), "USER node");
  assert.equal(last("ENTRYPOINT"), undefined);
  assert.deepEqual(JSON.parse(last("CMD").slice(4)), command.split(" "));
});

for (const [name, change] of [
  ["Personal startup", s => s.config.deploy.startCommand = "npm run start:deploy"],
  ["migration", s => s.config.deploy.preDeployCommand = ["npm run db:deploy"]],
  ["custom build", s => s.config.build.buildCommand = "npm run build"],
  ["other Dockerfile", s => s.config.build.dockerfilePath = "Dockerfile"],
  ["other builder", s => s.config.build.builder = "NIXPACKS"],
  ["wrong build context", s => s.config.source = { rootDirectory: "/services/cloud" }],
  ["legacy config", s => s.config.railwayConfigFile = "/railway.json"],
  ["different health check", s => s.config.deploy.healthcheckPath = "/"],
  ["pending override", s => s.staged.config.deploy = { startCommand: "npm start" }],
  ["missing settings", s => delete s.config],
]) {
  test("Reject " + name, () => {
    const snapshot = settings();
    change(snapshot);
    assert.throws(() => checkRailway(snapshot));
  });
}
