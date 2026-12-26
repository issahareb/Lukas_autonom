// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from "zod";
import { decrypt, encrypt, vaultReady } from "../lib/vault";

// Application registration and the operator's grants are different records.
// Reserved IDs cannot pass the plugin selector or the account connection routes.
const targets = ["google", "google-ads", "meta-ads"] as const;
type Target = (typeof targets)[number];
const token = z.string().regex(/^[!-~]{1,8192}$/);
const google = z
  .object({
    clientId: token,
    clientSecret: token,
  })
  .strict();
const ads = z
  .object({
    version: z.string().regex(/^v\d{1,3}$/),
    developerToken: token,
    manager: z
      .string()
      .regex(/^[1-9]\d{0,23}$/)
      .optional(),
  })
  .strict();
const meta = z.object({ version: z.string().regex(/^v\d{1,3}\.0$/) }).strict();
const schema = { google, "google-ads": ads, "meta-ads": meta };
export type GoogleApp = z.infer<typeof google>;
export type ProviderConfig = {
  google?: GoogleApp;
  "google-ads"?: z.infer<typeof ads>;
  "meta-ads"?: z.infer<typeof meta>;
};
type Source = "server" | "dashboard" | "partial" | "locked" | "missing";
type Store = {
  query(
    sql: string,
    args: unknown[],
  ): Promise<{ rows: Record<string, unknown>[] }>;
};
const dependencies = {
  google: ["gmail", "drive", "google-ads"],
  "google-ads": ["google-ads"],
  "meta-ads": ["meta-ads"],
};

export function callback(site = process.env.LUKAS_PUBLIC_URL || "") {
  const origin = new URL(site);
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  )
    throw Error("Origin");
  return origin.origin + "/api/plugins/google/callback";
}

function serverSettings(id: Target) {
  const env = process.env;
  const values = {
    google: {
      clientId: env.GOOGLE_CLIENT_ID?.trim(),
      clientSecret: env.GOOGLE_CLIENT_SECRET?.trim(),
    },
    "google-ads": {
      version: env.GOOGLE_ADS_VERSION?.trim(),
      developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim(),
      manager: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.trim() || undefined,
    },
    "meta-ads": { version: env.META_ADS_VERSION?.trim() },
  }[id];
  if (!Object.values(values).some(Boolean)) return null;
  return schema[id].safeParse(values);
}

export async function providerSettings(db: Store) {
  const rows = (
    await db.query(
      "SELECT id,secret,revision FROM lukas_personal_plugins WHERE id LIKE 'setup:%'",
      [],
    )
  ).rows;
  const config: ProviderConfig = {};
  const status = {} as Record<Target, { source: Source; revision: number }>;
  for (const id of targets) {
    const row = rows.find((r) => r.id === "setup:" + id);
    const server = serverSettings(id);
    let source: Source = "missing";
    if (server) {
      // Never combine a value controlled by the server with a dashboard override.
      source = server.success ? "server" : "partial";
      if (server.success) Object.assign(config, { [id]: server.data });
    } else if (row?.secret) {
      try {
        const saved = JSON.parse(decrypt(String(row.secret)));
        if (saved.kind !== "setup:" + id) throw Error("Wrong target");
        Object.assign(config, { [id]: schema[id].parse(saved.value) });
        source = "dashboard";
      } catch {
        source = "locked";
      }
    }
    status[id] = { source, revision: Number(row?.revision ?? 0) };
  }
  let redirect: string | null = null;
  try {
    redirect = callback();
  } catch {
    /* No trusted HTTPS origin configured. */
  }
  return { config, publicStatus: { ...status, callback: redirect } };
}

export async function saveProvider(
  db: Store,
  name: unknown,
  body: unknown,
  origin: string | undefined,
) {
  const id = z.enum(targets).parse(name);
  if (
    !vaultReady() ||
    serverSettings(id) ||
    origin !== new URL(callback()).origin
  )
    throw Error("Setup unavailable");
  const { revision, ...values } = z
    .object({ revision: z.number().int().nonnegative() })
    .passthrough()
    .parse(body);
  const key = "setup:" + id;
  let secret: string | null = null;
  if (values.remove === true) {
    z.object({ remove: z.literal(true) })
      .strict()
      .parse(values);
  } else {
    if (id === "google") {
      if (values.redirectUri !== callback()) throw Error("Redirect mismatch");
      delete values.redirectUri;
      z.string()
        .regex(/^[0-9]+-[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/)
        .parse(values.clientId);
    }
    const value = schema[id].parse(values);
    secret = encrypt(JSON.stringify({ kind: key, value }));
  }
  await db.query(
    "INSERT INTO lukas_personal_plugins(id) VALUES ($1) ON CONFLICT DO NOTHING",
    [key],
  );
  const result = await db.query(
    `UPDATE lukas_personal_plugins SET secret=$2, revision=revision+1
     WHERE id=$1 AND revision=$3 AND (secret IS NULL) <> ($2::text IS NULL)
       AND NOT EXISTS (SELECT 1 FROM lukas_personal_plugins WHERE id=ANY($4::text[])
         AND (secret IS NOT NULL OR pending IS NOT NULL OR expires_at>now()))
     RETURNING id`,
    [key, secret, revision, dependencies[id]],
  );
  if (result.rows.length !== 1)
    throw Error("Disconnect before changing settings");
  return { saved: secret !== null };
}
