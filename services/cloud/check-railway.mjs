// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const command = "node services/cloud/dist/server.mjs";

// Read the redacted get-service-config result. Don't log the input or interpolate
// setting values into errors. A pending config change needs a fresh review.
export function checkRailway(snapshot) {
  const { config, staged } = snapshot ?? {};
  const { build, deploy, source } = config ?? {};
  if (!build || !deploy) throw Error("Missing Railway service configuration");
  if (staged != null && (!staged.config || Object.keys(staged.config).length))
    throw Error("Review pending service settings before deployment");
  if (config.railwayConfigFile || config.configFile || config.environments)
    throw Error("Unexpected configuration override");
  const root = source?.rootDirectory ?? config.rootDirectory;
  if (root && root !== "/") throw Error("Build context must be the repository root");
  if (build.builder !== "DOCKERFILE" || build.dockerfilePath !== "services/cloud/Dockerfile" || build.buildCommand)
    throw Error("Expected the Cloud Dockerfile without a custom build command");
  const pre = deploy.preDeployCommand;
  if (pre != null && !(Array.isArray(pre) && pre.length === 0))
    throw Error("Pre-deploy commands are not allowed on the Cloud service");
  if (deploy.startCommand !== command) throw Error("Expected the Cloud server start command");
  if (deploy.healthcheckPath !== "/api/healthz") throw Error("Unexpected Cloud health check");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    throw Error("Expected Railway service settings as JSON on stdin");
  }
  checkRailway(snapshot);
  console.log("Cloud build, startup and health check settings verified. No deployment requested.");
}
