// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Policy-only fixtures have no live registry. Supply the pre-resolved review
// that the real dispatcher obtains from connectorFor. The connector-permissions
// suite exercises the registry and network boundary separately.
import {createHash} from "node:crypto";

export function fixtureReview(slug, tool, riskTier="R2") {
  return Object.freeze({slug, tool, riskTier, serverId:1, destination:"https://fixture.invalid",
    scope:createHash("sha256").update(JSON.stringify([slug, tool, riskTier])).digest("hex")});
}

export function withReview(check, review) {
  return (name, input, id, message, key, time, ...rest) =>
    name === "mcp_call" || name.startsWith("mcp__")
      ? check(name,input,id,message,key,time,review)
      : check(name,input,id,message,key,time,...rest);
}
