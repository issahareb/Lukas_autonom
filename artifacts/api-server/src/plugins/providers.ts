// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { z } from "zod";
import type { GoogleApp, ProviderConfig } from "./provider-settings";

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

export const googleScopes = {
  gmail: "https://www.googleapis.com/auth/gmail.metadata",
  drive: "https://www.googleapis.com/auth/drive.metadata.readonly",
  "google-ads": "https://www.googleapis.com/auth/adwords",
};
export type GoogleId = keyof typeof googleScopes;
export type AdId = "google-ads" | "meta-ads";
export type Plugin = GoogleId | "meta-ads" | "higgsfield";
export type Access = {
  id: Plugin;
  key: string;
  account: string;
  clientId?: string;
  ads?: ProviderConfig["google-ads"];
  meta?: ProviderConfig["meta-ads"];
};
export const googleId = (id: string): id is GoogleId =>
  Object.hasOwn(googleScopes, id);
export const adId = (id: string): id is AdId =>
  id === "google-ads" || id === "meta-ads";
export const digits = z.string().regex(/^[1-9]\d{0,23}$/);
const token = z
  .string()
  .min(1)
  .max(8192)
  .regex(/^[!-~]+$/);
export function ready(id: Plugin, config: ProviderConfig) {
  if (id === "higgsfield") return true;
  if (id === "meta-ads") return !!config[id];
  try {
    callback();
  } catch {
    return false;
  }
  return !!config.google && (id !== "google-ads" || !!config[id]);
}

export function googleUrl(
  id: GoogleId,
  state: string,
  challenge: string,
  app: GoogleApp,
  site?: string,
) {
  return (
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: app.clientId,
      redirect_uri: callback(site),
      response_type: "code",
      access_type: "offline",
      prompt: "consent select_account",
      scope: googleScopes[id],
      include_granted_scopes: "false",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    })
  );
}

export async function providerJson(url: string, init: RequestInit) {
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok || !response.body) throw Error("Provider");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) throw Error("Limit");
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
}
async function googleToken(app: GoogleApp, parameters: Record<string, string>) {
  return z
    .object({
      access_token: token,
      refresh_token: token.optional(),
      scope: z.string().optional(),
    })
    .parse(
      await providerJson("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id: app.clientId,
          client_secret: app.clientSecret,
          ...parameters,
        }),
      }),
    );
}
export async function exchange(
  id: GoogleId,
  code: string,
  verifier: string,
  app: GoogleApp,
  site?: string,
) {
  const result = await googleToken(app, {
    code,
    code_verifier: verifier,
    redirect_uri: callback(site),
    grant_type: "authorization_code",
  });
  if (result.scope !== googleScopes[id] || !result.refresh_token)
    throw Error("Scope");
  return result.refresh_token;
}

export async function session(
  access: Access,
  config: ProviderConfig,
  serverClient: boolean,
): Promise<Access> {
  if (access.id === "meta-ads") return { ...access, meta: config["meta-ads"] };
  if (
    !googleId(access.id) ||
    !config.google ||
    (access.clientId
      ? access.clientId !== config.google.clientId
      : !serverClient)
  )
    throw Error("OAuth client changed");
  const result = await googleToken(config.google, {
    refresh_token: access.key,
    grant_type: "refresh_token",
  });
  if (result.scope !== undefined && result.scope !== googleScopes[access.id])
    throw Error("Scope");
  return {
    ...access,
    key: result.access_token,
    ads: access.id === "google-ads" ? config["google-ads"] : undefined,
  };
}

export async function readGoogle(access: Access, check?: () => Promise<void>) {
  await check?.();
  const headers = { Authorization: "Bearer " + access.key };
  if (access.id === "drive") {
    const params = new URLSearchParams({
      q: "trashed = false",
      pageSize: "12",
      orderBy: "modifiedTime desc",
      fields: "files(id,name,modifiedTime)",
    });
    const data = await providerJson(
      "https://www.googleapis.com/drive/v3/files?" + params,
      { headers },
    );
    return z
      .object({
        files: z
          .array(
            z.object({
              id: z.string().regex(/^[\w-]+$/),
              name: z.string(),
              modifiedTime: z.string(),
            }),
          )
          .max(12),
      })
      .parse(data)
      .files.map((f) => ({
        title: f.name.slice(0, 200),
        subtitle: f.modifiedTime,
        href: "https://drive.google.com/open?id=" + f.id,
      }));
  }
  if (access.id !== "gmail") throw Error("Unsupported");
  const base = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
  const list = await providerJson(
    base + "?labelIds=INBOX&maxResults=6&fields=messages(id)",
    { headers },
  );
  const messages =
    z
      .object({
        messages: z
          .array(z.object({ id: z.string().regex(/^[a-zA-Z0-9]+$/) }))
          .max(6)
          .optional(),
      })
      .parse(list).messages ?? [];
  return Promise.all(
    messages.map(async ({ id }) => {
      await check?.();
      const data = await providerJson(
        base +
          "/" +
          id +
          "?format=metadata&metadataHeaders=Subject&metadataHeaders=From&fields=payload(headers)",
        { headers },
      );
      const rows = z
        .object({
          payload: z.object({
            headers: z
              .array(z.object({ name: z.string(), value: z.string() }))
              .optional(),
          }),
        })
        .parse(data).payload.headers;
      const field = (k: string) =>
        rows?.find((r) => r.name.toLowerCase() === k)?.value.slice(0, 200) ||
        "—";
      return {
        title: field("subject"),
        subtitle: field("from"),
        href: "https://mail.google.com/mail/u/0/#inbox/" + id,
      };
    }),
  );
}

export type Campaign = {
  id: string;
  name: string;
  status: "active" | "paused" | "other";
  currency: string;
  clicks: number;
  spend: number | null;
  budget: number | null;
  budgetRef: string | null;
};
export type Operation = "pause" | "resume" | "budget";
function natural(value: unknown) {
  const n =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(n);
}
function campaignApi(access: Access) {
  const { id, account, key } = access;
  if (!adId(id)) throw Error("Provider");
  digits.parse(account);
  const headers: Record<string, string> = { Authorization: "Bearer " + key };
  if (id === "meta-ads") {
    if (!access.meta) throw Error("Provider");
    return {
      headers,
      base: "https://graph.facebook.com/" + access.meta.version + "/",
    };
  }
  if (!access.ads) throw Error("Provider");
  headers["developer-token"] = token.parse(access.ads.developerToken);
  if (access.ads.manager)
    headers["login-customer-id"] = digits.parse(access.ads.manager);
  headers["Content-Type"] = "application/json";
  return {
    headers,
    base:
      "https://googleads.googleapis.com/" +
      access.ads.version +
      "/customers/" +
      account +
      "/",
  };
}
const currencies = z.enum(["EUR", "USD", "GBP", "CHF"]);
export async function campaigns(
  access: Access,
  target?: string,
): Promise<Campaign[]> {
  const { base, headers } = campaignApi(access);
  if (target !== undefined) digits.parse(target);
  if (access.id === "meta-ads") {
    const params = new URLSearchParams({
      fields:
        "currency,campaigns.limit(25){id,name,status,daily_budget,insights.date_preset(today){spend,clicks}}",
    });
    let data: unknown;
    if (target) {
      const account = z
        .object({ currency: currencies })
        .parse(
          await providerJson(
            base + "act_" + access.account + "?fields=currency",
            { headers },
          ),
        );
      const campaign = await providerJson(
        base +
          target +
          "?fields=account_id,id,name,status,daily_budget,insights.date_preset(today){spend,clicks}",
        { headers },
      );
      z.object({
        account_id: z.literal(access.account),
        id: z.literal(target),
      }).parse(campaign);
      data = { currency: account.currency, campaigns: { data: [campaign] } };
    } else
      data = await providerJson(base + "act_" + access.account + "?" + params, {
        headers,
      });
    const result = z
      .object({
        currency: currencies,
        campaigns: z.object({
          data: z
            .array(
              z.object({
                id: digits,
                name: z.string(),
                status: z.string(),
                daily_budget: z.string().optional(),
                insights: z
                  .object({
                    data: z
                      .array(
                        z.object({
                          spend: z.string().regex(/^\d+(?:\.\d{1,2})?$/),
                          clicks: z.string(),
                        }),
                      )
                      .max(1),
                  })
                  .optional(),
              }),
            )
            .max(25),
        }),
      })
      .parse(data);
    return result.campaigns.data.map((c) => {
      const today = c.insights?.data[0];
      return {
        id: c.id,
        name: c.name,
        status:
          c.status === "ACTIVE"
            ? "active"
            : c.status === "PAUSED"
              ? "paused"
              : "other",
        currency: result.currency,
        clicks: today ? natural(today.clicks) : 0,
        spend: today ? natural(Math.round(Number(today.spend) * 100)) : null,
        budget:
          c.daily_budget && c.daily_budget !== "0"
            ? natural(c.daily_budget)
            : null,
        budgetRef: null,
      };
    });
  }
  const query =
    "SELECT campaign.id, campaign.name, campaign.status, customer.currency_code, " +
    "campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.explicitly_shared, " +
    "campaign_budget.period, metrics.cost_micros, metrics.clicks FROM campaign WHERE segments.date DURING TODAY " +
    "AND campaign.status IN ('ENABLED','PAUSED')" +
    (target
      ? " AND campaign.id = " + target
      : " ORDER BY metrics.cost_micros DESC LIMIT 25");
  const raw = await providerJson(base + "googleAds:search", {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });
  const result = z
    .object({
      results: z
        .array(
          z.object({
            campaign: z.object({
              id: digits,
              name: z.string(),
              status: z.string(),
            }),
            customer: z.object({ currencyCode: currencies }),
            campaignBudget: z
              .object({
                resourceName: z.string(),
                amountMicros: z.string().optional(),
                explicitlyShared: z.boolean().optional(),
                period: z.string().optional(),
              })
              .optional(),
            metrics: z
              .object({
                costMicros: z.string().optional(),
                clicks: z.string().optional(),
              })
              .optional(),
          }),
        )
        .max(25)
        .optional(),
    })
    .parse(raw);
  return (result.results ?? []).map(
    ({ campaign: c, customer, metrics, campaignBudget: b }) => {
      const single =
        b &&
        b.explicitlyShared === false &&
        b.period === "DAILY" &&
        b.amountMicros &&
        b.resourceName.startsWith(
          "customers/" + access.account + "/campaignBudgets/",
        ) &&
        /^customers\/\d+\/campaignBudgets\/\d+$/.test(b.resourceName) &&
        natural(b.amountMicros) % 10000 === 0;
      return {
        id: c.id,
        name: c.name,
        status:
          c.status === "ENABLED"
            ? "active"
            : c.status === "PAUSED"
              ? "paused"
              : "other",
        currency: customer.currencyCode,
        clicks: natural(metrics?.clicks ?? "0"),
        spend: metrics?.costMicros
          ? Math.floor(natural(metrics.costMicros) / 10000)
          : null,
        budget: single ? natural(b.amountMicros) / 10000 : null,
        budgetRef: single ? b.resourceName : null,
      };
    },
  );
}

// Only callable after the local, single-use action reservation. Never retry a write.
export async function changeCampaign(
  access: Access,
  item: Campaign,
  operation: Operation,
  cents: number | null,
) {
  const { base, headers } = campaignApi(access);
  digits.parse(item.id);
  if (
    operation === "budget" &&
    (!Number.isSafeInteger(cents) ||
      !cents ||
      cents < 1 ||
      cents > 100_000_000 ||
      item.budget === null)
  )
    throw Error("Budget");
  if (access.id === "meta-ads") {
    const body = new URLSearchParams(
      operation === "budget"
        ? { daily_budget: String(cents) }
        : { status: operation === "pause" ? "PAUSED" : "ACTIVE" },
    );
    const result = await providerJson(base + item.id, {
      method: "POST",
      headers,
      body,
    });
    z.object({ success: z.literal(true) }).parse(result);
  } else {
    const budget = operation === "budget";
    const resourceName = budget
      ? item.budgetRef
      : "customers/" + access.account + "/campaigns/" + item.id;
    if (!resourceName) throw Error("Unavailable");
    const update = budget
      ? { resourceName, amountMicros: String(cents! * 10000) }
      : { resourceName, status: operation === "pause" ? "PAUSED" : "ENABLED" };
    const result = await providerJson(
      base + (budget ? "campaignBudgets" : "campaigns") + ":mutate",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          operations: [
            { update, updateMask: budget ? "amountMicros" : "status" },
          ],
        }),
      },
    );
    z.object({
      results: z.tuple([z.object({ resourceName: z.literal(resourceName) })]),
    }).parse(result);
  }
}

// A home counter never needs messages.list, a query or message contents.
export async function gmailUnread(access: Access): Promise<number> {
  if (access.id !== "gmail") throw Error("Provider");
  const label = await providerJson(
    "https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX?fields=messagesUnread",
    { headers: { Authorization: "Bearer " + access.key } },
  );
  return z.object({ messagesUnread: z.number().int().nonnegative() }).parse(label).messagesUnread;
}
