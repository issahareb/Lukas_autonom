// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Static contracts for the Enterprise source boundary. Only the operator chooses
// servers and scopes. A model can supply a query or a draft, never a destination.
import { createHash } from "node:crypto";
import { pluginEnabled } from "./access-policy.mjs";

const read = (scope, destination, proof, cost = "external-service") =>
  Object.freeze({version:1,scope,destination,effect:"read",proof,cost,reconciliation:"no-write"});
export const operations = Object.freeze({
  documents: read("knowledge", "granted documents", "document IDs", "local"),
  localMcp: read("mcp", "in-memory document lookup", "document IDs", "local"),
  remoteMcp: read("mcp", "registered HTTPS origin, path, tool and argument", "bounded text records"),
  gmail: read("gmail", "Google OAuth and Gmail inbox metadata", "message IDs"),
  drive: read("drive", "Google OAuth and Drive file metadata", "file IDs"),
  inbox: read("mail", "configured TLS mailbox on port 993", "message UIDs"),
  outlook: read("mail", "bound Graph mailbox", "Graph message IDs"),
  sharepoint: read("project", "bound SharePoint site and list", "Graph item IDs"),
  tasks: read("project", "configured ClickUp list IDs", "task IDs"),
  recordings: read("meeting", "configured Fathom recording IDs", "recording IDs"),
  createTask: Object.freeze({version:1,scope:"project",destination:"one approved ClickUp list",
    effect:"create",proof:"task ID bound to user, intent, attempt, payload and list",
    cost:"external-service",reconciliation:"hold uncertain orders for human review"}),
});

export function permit(operation) {
  const rule = Object.hasOwn(operations, operation) && operations[operation];
  if (!rule || rule.version !== 1 || (rule.cost !== "local" && !pluginEnabled(rule.scope)))
    throw Error("Connector disabled or unknown");
  return rule;
}

export async function beforeRequest(operation, authorize) {
  permit(operation);
  if (authorize && (await authorize()) !== true) throw Error("Access revoked");
}

export function endpointMap(raw) {
  let records;
  try { records = JSON.parse(raw ?? "[]"); } catch { return new Map(); }
  if (!Array.isArray(records) || records.length > 128) return new Map();
  const endpoints = new Map(), seen = new Set(), duplicate = new Set();
  for (const record of records) {
    if (!record || typeof record.name !== "string") continue;
    const name = record.name;
    const label = name.normalize("NFKC").trim().toLowerCase();
    if (seen.has(label)) duplicate.add(label);
    seen.add(label);
    const {url, tool, version=1, argument="query"} = record;
    if (version !== 1 || Object.keys(record).some(k => !["name","url","tool","version","argument"].includes(k)) ||
        !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(name) || name.trim() !== name ||
        typeof url !== "string" || url.length > 2048 || /[\s\\?#]/.test(url) ||
        typeof tool !== "string" || !/^[\w.-]{1,128}$/.test(tool) ||
        typeof argument !== "string" || !/^\w{1,40}$/.test(argument) ||
        ["__proto__","constructor","prototype"].includes(argument)) continue;
    let endpoint;
    try { endpoint = new URL(url); } catch { continue; }
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
        endpoint.hash || endpoint.search || !url.startsWith("https://")) continue;
    const registration = digest(["enterprise-read", version, name, endpoint.href, tool, argument]);
    endpoints.set(name,Object.freeze({name, url:endpoint.href, tool, argument, registration}));
  }
  for (const key of endpoints.keys())
    if (duplicate.has(key.normalize("NFKC").toLowerCase())) endpoints.delete(key);
  return endpoints;
}

function stable(value, depth=0) {
  if (depth > 32) throw Error("Tool schema too deep");
  if (Array.isArray(value)) return value.map(v => stable(v, depth+1));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k], depth+1)]));
  return value;
}
const digest = value => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");

export function toolRevision(def, entry) {
  const argument = entry.argument;
  const schema = def?.inputSchema;
  if (def?.name !== entry.tool || def.annotations?.readOnlyHint !== true ||
      def.annotations?.destructiveHint === true || schema?.type !== "object" ||
      !Object.hasOwn(schema.properties ?? {}, argument) || schema.properties[argument]?.type !== "string" ||
      (schema.required ?? []).some(key => key !== argument))
    throw Error("Approved read-only tool unavailable");
  return digest(["tool", 1, def.name, def.description, schema, def.outputSchema, def.annotations]);
}
