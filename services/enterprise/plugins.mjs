// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pluginEnabled } from "./access-policy.mjs";
import { available, searchMcp } from "./mcp.mjs";
import crypto from "node:crypto";
import { ImapFlow } from "imapflow";
import { connectionStatus, probeSource } from "./sources.mjs";
const env = process.env;
export const hosts = [
  "imap.gmail.com",
  "imap.mail.me.com",
  "imap.mail.yahoo.com",
  "imap.gmx.net",
  "imap.web.de",
  "imap.ionos.de",
  "imap.strato.de",
  "secureimap.t-online.de",
  ...(env.ENTERPRISE_MAIL_HOSTS || "").split(",").filter(Boolean),
];
const master = env.ENTERPRISE_PLUGIN_KEY;
export const writable = /^[a-f0-9]{64}$/i.test(master || "");
export const kinds = ["mail", "project", "meeting", "mcp", "slack"];
export function seal(data, scope) {
  if (!writable) throw Error("Plugin key missing");
  const iv = crypto.randomBytes(12);
  const enc = crypto.createCipheriv(
    "aes-256-gcm",
    Buffer.from(master, "hex"),
    iv,
  );
  enc.setAAD(Buffer.from(scope));
  const bytes = Buffer.concat([enc.update(JSON.stringify(data)), enc.final()]);
  return Buffer.concat([iv, enc.getAuthTag(), bytes]).toString("base64");
}
export function open(data, scope) {
  const bytes = Buffer.from(data, "base64"),
    dec = crypto.createDecipheriv(
      "aes-256-gcm",
      Buffer.from(master, "hex"),
      bytes.subarray(0, 12),
    );
  dec.setAuthTag(bytes.subarray(12, 28));
  dec.setAAD(Buffer.from(scope));
  return JSON.parse(
    Buffer.concat([dec.update(bytes.subarray(28)), dec.final()]),
  );
}
export function normalize(kind, p) {
  const secret = String(p.secret || "").trim();
  if (!secret || secret.length > 4096 || /[\r\n]/.test(secret))
    throw Error("Missing secret");
  if (kind === "mcp" && available.includes(p.name))
    return { key: secret, name: p.name };
  if (kind === "slack") {
    if (
      !/^T[A-Z0-9]{5,24}$/.test(p.team) ||
      !/^A[A-Z0-9]{5,24}$/.test(p.app) ||
      !/^[a-f0-9]{32}$/i.test(secret)
    )
      throw Error("Invalid Slack");
    return {
      SLACK_SIGNING_SECRET: secret,
      SLACK_TEAM_ID: p.team,
      SLACK_APP_ID: p.app,
    };
  }
  if (kind === "mail") {
    if (!hosts.includes(p.host) || !/^\S{1,100}@[^\s@]{1,150}$/.test(p.login))
      throw Error("Invalid mailbox");
    return {
      ENTERPRISE_IMAP_HOST: p.host,
      ENTERPRISE_IMAP_USER: p.login,
      ENTERPRISE_IMAP_PASSWORD: secret,
    };
  }
  const ids = String(p.ids || "")
    .split(",")
    .map((x) => x.trim());
  if (!ids.length || ids.length > 5 || !ids.every((x) => /^\d{1,22}$/.test(x)))
    throw Error("Invalid IDs");
  if (kind === "project")
    return {
      ENTERPRISE_CLICKUP_TOKEN: secret,
      ENTERPRISE_CLICKUP_LIST_IDS: ids.join(","),
    };
  if (kind === "meeting")
    return {
      ENTERPRISE_FATHOM_KEY: secret,
      ENTERPRISE_FATHOM_MEETING_IDS: ids.join(","),
    };
  throw Error("Unknown plugin");
}
export async function verify(kind, config) {
  if (kind === "mcp") return searchMcp(config);
  if (kind === "mail") {
    const imap = new ImapFlow({
      host: config.ENTERPRISE_IMAP_HOST,
      port: 993,
      secure: true,
      auth: {
        user: config.ENTERPRISE_IMAP_USER,
        pass: config.ENTERPRISE_IMAP_PASSWORD,
      },
      logger: false,
      connectionTimeout: 6000,
      greetingTimeout: 6000,
      socketTimeout: 8000,
    });
    imap.on("error", () => imap.close());
    try {
      await imap.connect();
      await imap.status("INBOX", { messages: true });
    } finally {
      imap.close();
    }
  } else if (kind !== "slack") await probeSource(kind, config);
}
export function pluginStore(q) {
  const scope = (uid, kind) => (kind === "slack" ? "owner" : uid);
  async function config(uid, kind) {
    // Never use a saved credential or environment fallback for a disabled connector.
    if (!pluginEnabled(kind)) return {};
    const key = scope(uid, kind);
    const row = (
      await q(
        "SELECT secret FROM enterprise_plugins WHERE user_id=$1 AND kind=$2",
        [key, kind],
      )
    ).rows[0];
    if (row) return open(row.secret, key + "/" + kind);
    if (kind === "mcp") return {};
    if (kind === "slack" || uid === "owner") return env;
    return {};
  }
  async function view(user) {
    const rows = (
      await q(
        "SELECT kind,verified_at FROM enterprise_plugins WHERE user_id=$1 OR kind='slack' AND user_id='owner'",
        [user.id],
      )
    ).rows;
    const defaults = user.role === "owner" ? connectionStatus() : {};
    const visible = kinds.filter(
      (k) => k === "slack" || user.agents.includes(k),
    );
    return Object.fromEntries(
      visible.map((k) => {
        if (!pluginEnabled(k)) {
          // Local document grants remain usable without an external MCP server.
          const local = k === "mcp" && user.agents.includes("knowledge");
          return [k, { blocked: true, local, configured: local, verified: null, managed: false }];
        }
        const row = rows.find((x) => x.kind === k);
        const fallback =
          k === "slack"
            ? !!(env.SLACK_TEAM_ID && env.SLACK_SIGNING_SECRET)
            : !!defaults[k];
        const local = k === "mcp" && !row && user.agents.includes("knowledge");
        return [
          k,
          {
            local,
            configured: !!row || fallback || local,
            verified: row?.verified_at || null,
            managed: !row && fallback,
          },
        ];
      }),
    );
  }
  async function save(c, uid, k, data) {
    if (!pluginEnabled(k)) throw Error("Plugin disabled");
    const blob = seal(data, uid + "/" + k);
    await c.query(
      "INSERT INTO enterprise_plugins(user_id,kind,secret,verified_at) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,kind) DO UPDATE SET secret=EXCLUDED.secret,verified_at=EXCLUDED.verified_at",
      [uid, k, blob, k === "slack" ? null : new Date()],
    );
  }
  return { config, view, save };
}
