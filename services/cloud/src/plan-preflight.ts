// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Read-only activation check. No DB, socket, broker startup, grant module
// evaluation or provider traffic. Run in each isolated environment separately.
import { createPublicKey } from "node:crypto";
import { pathToFileURL } from "node:url";
import { verifiedGrantFile } from "./plan-broker-service";
import { planSettings } from "./plan-provider";
import { digest } from "./secrets";

export async function planPreflight(role: "worker" | "broker", env: NodeJS.ProcessEnv) {
  const prefix = role === "broker" ? "LUKAS_BROKER_PLAN_" : "LUKAS_CLOUD_PLAN_";
  const problems: string[] = [];
  if (env[prefix + "ENABLED"] === "on") problems.push("already_enabled");
  // Only test an in-memory copy. Leave the actual runtime switch unchanged.
  const settings = planSettings({ ...env, [prefix + "ENABLED"]: "on" }, role);
  if (!settings) problems.push("invalid_signing_keys_origin_client_or_models");
  if (role === "broker") {
    const port = Number(env.LUKAS_BROKER_PLAN_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("invalid_port");
    if (!/^postgres(ql)?:\/\//.test(env.LUKAS_BROKER_PLAN_DATABASE_URL ?? "")) problems.push("missing_broker_database");
    try { await verifiedGrantFile(env.LUKAS_BROKER_PLAN_MODULE_SHA256 ?? ""); }
    catch { problems.push("missing_or_changed_grant_module"); }
  } else {
    if (Buffer.from(env.LUKAS_CLOUD_SECRET ?? "", "base64").length !== 32) problems.push("missing_cloud_secret");
    if (!/^postgres(ql)?:\/\//.test(env.DATABASE_URL ?? "")) problems.push("missing_cloud_database");
  }
  let pairing: string | undefined;
  if (settings) {
    const keys = [createPublicKey(settings.signer), settings.verifier]
      .map(k => k.export({ type: "spki", format: "der" }).toString("base64"));
    if (role === "broker") keys.reverse();
    pairing = digest(JSON.stringify([settings.origin, settings.client, [...settings.models].sort(), ...keys]));
  }
  return { role, configurationComplete: !problems.length, problems, pairing };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const role = process.argv[2];
  if (role !== "worker" && role !== "broker") {
    process.exitCode = 2;
    console.error("Expected worker or broker");
  } else {
    void planPreflight(role, process.env).then(result => {
      console.log(JSON.stringify(result));
      if (!result.configurationComplete) process.exitCode = 1;
    }).catch(() => { process.exitCode = 1; });
  }
}
