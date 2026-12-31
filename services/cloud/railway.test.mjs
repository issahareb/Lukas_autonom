// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8");

test("Railway builds the hosted image and runs its unprivileged server without a Personal migration", () => {
  const config = JSON.parse(read("./railway.json"));
  assert.deepEqual(config.build, { builder: "DOCKERFILE", dockerfilePath: "services/cloud/Dockerfile" });
  assert.equal(config.environments, undefined, "environment overrides could change the startup command");
  assert.equal(config.deploy.preDeployCommand, undefined);
  assert.equal(config.deploy.healthcheckPath, "/api/healthz");
  const dockerfile = read("./Dockerfile");
  const last = instruction => dockerfile.match(new RegExp("^" + instruction + " +.+$", "gmi"))?.at(-1);
  assert.equal(last("USER"), "USER node");
  assert.equal(last("ENTRYPOINT"), undefined);
  const command = JSON.parse(last("CMD").slice(4));
  assert.deepEqual(command, ["node", "services/cloud/dist/server.mjs"]);
  assert.equal(config.deploy.startCommand, command.join(" "));
});
