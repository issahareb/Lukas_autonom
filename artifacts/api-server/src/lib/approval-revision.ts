// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { moduleRevision } from "./modules";
import { sensitiveProfile } from "./sensitive-profile";
import { WALLET_TENANT } from "./wallet-scope";
import { createHash } from "node:crypto";

// Increment the built-in revision for changes to authorization semantics.
// Operators can additionally invalidate grants with a new deployment epoch.
// This value is fixed per process. Never accept it from a tool or HTTP caller.
export const APPROVAL_REVISION = createHash("sha256").update(JSON.stringify([
  "lukas-approval-v4", WALLET_TENANT, moduleRevision, sensitiveProfile,
  process.env.LUKAS_POLICY_REVISION?.trim() || "default",
  process.env.LUKAS_EXECUTION_BACKEND?.trim().toLowerCase() || "docker",
  process.env.LUKAS_DIRECT_SSH_COMMANDS?.trim().toLowerCase() === "true",
  process.env.LUKAS_HOST_EXECUTOR_ENABLED?.trim().toLowerCase() === "true",
  process.env.LUKAS_ISOLATED_WORKSPACE === "workspace",
  process.env.LUKAS_AUFTRAG_AUFRUFE ?? "25",
  process.env.LUKAS_AUFTRAG_MINUTEN ?? "30",
  process.env.LUKAS_FREMDINHALT_MINUTEN ?? "30",
])).digest("hex");
