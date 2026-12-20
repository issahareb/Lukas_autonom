// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import pg from "pg";

const root = fileURLToPath(new URL("../../../../",import.meta.url));
export function privateUrl(value, admin = false) {
  assert.ok(value, "A disposable loopback test server is required");
  const url = new URL(value);
  assert.ok(["postgres:","postgresql:"].includes(url.protocol));
  assert.ok(["127.0.0.1","localhost","[::1]"].includes(url.hostname) && !url.search && !url.hash,
    "Tests only accept explicit local database addresses without query options");
  assert.match(url.pathname, admin ? /^\/postgres$/ : /^\/offline_[a-f0-9]{32}$/);
  url.hostname = url.hostname === "localhost" ? "127.0.0.1" : url.hostname;
  return url;
}

export function runInFixture(url, args, {signal = null, timeout = 60_000, flags = {}} = {}) {
  const target = privateUrl(url);
  const child = spawnSync(process.execPath, args, {
    cwd:root, timeout, encoding:"utf8",
    env:{PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,TSX_DISABLE_CACHE:"1",TZ:"UTC",
      NODE_ENV:"production", LUKAS_FREMDINHALT_MINUTEN:"30", ...flags, DATABASE_URL:target.href},
  });
  const clean = text => String(text ?? "").replaceAll(target.href, "[fixture]")
    .replace(/postgres(?:ql)?:\/\/\S+/gi,"[fixture]");
  if (child.error || child.signal !== signal || child.status !== (signal ? null : 0)) {
    throw Error(clean([child.error,child.signal,child.status,child.stdout,child.stderr].join("\n")).slice(-2400));
  }
  return clean(child.stdout);
}

export async function withPostgres(work, {migrate = true} = {}) {
  const url = privateUrl(process.env.ADMIN_DATABASE_URL,true);
  const admin = new pg.Client({connectionString:url.href});
  const name = "offline_" + randomUUID().replaceAll("-","");
  await admin.connect();
  try {
    await admin.query("CREATE DATABASE " + name);
    try {
      url.pathname = "/" + name;
      if (migrate) runInFixture(url.href, ["lib/db/deploy.mjs"]);
      const db = new pg.Client({connectionString:url.href});
      await db.connect();
      try { return await work(db, url.href); } finally { await db.end(); }
    } finally { await admin.query("DROP DATABASE " + name + " WITH (FORCE)"); }
  } finally { await admin.end(); }
}
