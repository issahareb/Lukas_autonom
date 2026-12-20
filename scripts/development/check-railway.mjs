// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Read-only operator probe. Never import a host app, a model client or a worker.
import { readPolicy } from "../../lib/lukas-core/src/development/policy.ts";
import { railwayProvider } from "../../lib/lukas-core/src/development/railway.ts";
import { LabError } from "../../lib/lukas-core/src/development/project.ts";

const policy = readPolicy();
if (!policy) {
  console.error("Development is off or its server settings are incomplete. No request was made.");
  process.exitCode = 1;
} else {
  try {
    await railwayProvider(policy).preflight(AbortSignal.timeout(30_000));
    console.log(
      "The project token matches the configured target. No service instances or active sandboxes were found.",
    );
    console.log(
      "No resources created. Model access, budget, provisioning and cleanup still require separate checks.",
    );
  } catch (error) {
    const reason =
      error instanceof LabError && error.code === "environment-in-use"
        ? "The target is occupied. Choose a dedicated empty environment."
        : "Could not verify the project, environment and token permissions.";
    console.error(reason + " No resources were requested.");
    process.exitCode = 1;
  }
}
