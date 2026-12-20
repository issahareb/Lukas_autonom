// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pluginEnabled } from "./access-policy.mjs";
import { createRemoteJWKSet, jwtVerify } from "jose";

// Single-tenant Azure Bot, public Microsoft cloud. Only personal Teams conversations.
const tenant = process.env.ENTERPRISE_ENTRA_TENANT;
const client = process.env.ENTERPRISE_BOT_CLIENT;
const secret = process.env.ENTERPRISE_BOT_SECRET;
const keys = createRemoteJWKSet(
  new URL("https://login.botframework.com/v1/.well-known/keys"),
);
export const teams = Boolean(
  pluginEnabled("teams") && tenant && client && secret && process.env.ENTERPRISE_TEAMS_USERS,
);

export async function activity(req, data) {
  if (!teams || !req.headers.authorization?.startsWith("Bearer "))
    throw Error("Bot disabled");
  const { payload } = await jwtVerify(
    req.headers.authorization.slice(7),
    keys,
    {
      issuer: "https://api.botframework.com",
      audience: client,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "nbf", "serviceurl"],
    },
  );
  if (
    payload.serviceurl !== data.serviceUrl ||
    !/^https:\/\/smba\.trafficmanager\.net\/[a-zA-Z0-9-]+\/$/.test(
      data.serviceUrl,
    ) ||
    data.type !== "message" ||
    data.channelId !== "msteams" ||
    data.conversation?.conversationType !== "personal" ||
    data.channelData?.tenant?.id !== tenant ||
    !data.from?.aadObjectId ||
    !data.id ||
    typeof data.conversation.id !== "string" ||
    !data.conversation.id.startsWith("a:") ||
    !(Math.abs(Date.parse(data.timestamp) - Date.now()) < 300000)
  )
    throw Error("Untrusted activity");
  const [agent, ...words] = String(data.text ?? "")
    .trim()
    .split(/\s+/);
  return {
    agent,
    query: words.join(" "),
    oid: data.from.aadObjectId,
    receipt: JSON.stringify(["teams", tenant, data.conversation.id, data.id]),
    url:
      data.serviceUrl +
      "v3/conversations/" +
      encodeURIComponent(data.conversation.id) +
      "/activities",
  };
}
export async function replyTeams(url, text) {
  if (!teams) throw Error("Bot disabled");
  const r = await fetch(
    "https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/token",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        client_id: client,
        client_secret: secret,
        grant_type: "client_credentials",
        scope: "https://api.botframework.com/.default",
      }),
    },
  );
  if (!r.ok) throw Error("Bot token unavailable");
  const { access_token } = await r.json();
  if (!access_token) throw Error("No bot token");
  return fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      authorization: "Bearer " + access_token,
      "content-type": "application/json",
    },
    body: JSON.stringify({ type: "message", textFormat: "plain", text }),
  });
}
