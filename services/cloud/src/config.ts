// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Everything the service needs to know from outside. A sign-in that is only half configured is a
 * start error: a button that fails for every user is worse than a service that does not start.
 */
import { economy, advanced } from "./dynamic-routing";
import { nimbleEnabled } from "@workspace/lukas-core/research/nimble-config";
import { cloudModules } from "./modules";
import { isPlan, type PlanName } from "./plans";

export type Config = {
  store: boolean;
  otherAI?: string;
  port: number;
  databaseUrl: string;
  /** Bundle ID of the iPhone app. Apple's sign-in tokens and purchases are only valid for it. */
  app: string;
  /** With this key, deleting an account also ends the sign-in at Apple. Apple requires that. */
  apple?: { team: string; keyId: string; key: string };
  /** Apple's service for notifications, only if it is not the usual one. */
  push?: string;
  /** The OAuth client of the iPhone app. It has no secret. */
  google?: { client: string };
  /** The OAuth client at X, a "native app" without a secret or a "web app" with one. The browser returns over `address`. */
  x?: { client: string; secret?: string; address: string };
  /** Encrypts what accounts store here, for example their own API keys. Without it they cannot store any. */
  secret?: Buffer;
  /** Over SMTP, or over HTTPS with a key of Resend. */
  mail?: { from: string; smtp?: string; resend?: string };
  /** News for people who want it: the sender, who stands behind it, and the public address of this service for the links. */
  news?: { from: string; imprint: string; address: string };
  /** Purchases from TestFlight and from Apple's reviewers. They cost nothing. */
  sandbox: boolean;
  /** The model of the Free plan and who takes over if it does not answer. */
  freeModels: string[];
  /** A single reviewed vision model. Never switch providers during a stream. */
  videoModel?: string;
  /** What all free accounts together may cost per day. */
  freeDailyUsd: number;
  /** Accounts with a plan that nobody pays for: address to plan. */
  grants: ReadonlyMap<string, PlanName>;
  /** Work at fixed times. Off until somebody switches it on. */
  jobs: boolean;
  /** Who may invite others: proven addresses. */
  owners: ReadonlySet<string>;
  /** What one invitation may cost at most. Without it, the month of its plan. And what all of a month may cost together. */
  invitations: { each?: number; together: number };
  /** Questions without signing in, once per device. Needs the Apple key, with DeviceCheck switched on for it. */
  guests?: { questions: number; address: string };
  /** For demanding tasks of the paid plans. The first one whose provider is connected answers. */
  premiumModels: string[];
  nimble?: boolean;
  braveKey?: string;
  formBrowser?: { origin: string; token: string };
  /** Where the computers of the paying accounts run: a Railway environment for them alone, and a token that is only valid there. */
  ide?: boolean;
  computers?: { token: string; environment: string; region: string };
};

type Env = Record<string, string | undefined>;

export function readConfig(env: Env = process.env): Config {
  const text = (name: string) => env[name]?.trim() || undefined;
  const need = (name: string) => {
    const value = text(name);
    if (!value) throw Error(name + " is required");
    return value;
  };
  /** All of them or none. */
  const group = (...names: string[]) => {
    const values = names.map(text);
    if (values.every((value) => !value)) return;
    const missing = names.filter((_, i) => !values[i]);
    if (missing.length) throw Error("Incomplete configuration, missing: " + missing.join(", "));
    return values as string[];
  };
  const formService = group("LUKAS_CLOUD_BROWSER_URL", "LUKAS_CLOUD_BROWSER_TOKEN");
  const formBrowser = formService && {origin:formService[0].replace(/\/$/,""),token:formService[1]};
  if (formBrowser && (!/^(?:https:\/\/[a-z0-9.-]+|http:\/\/[a-z0-9.-]+\.railway\.internal)(?::\d+)?$/i.test(formBrowser.origin)
      || formBrowser.token.length < 32)) throw Error("Invalid cloud form browser configuration");
  const apple = group("LUKAS_CLOUD_APPLE_TEAM", "LUKAS_CLOUD_APPLE_KEY_ID", "LUKAS_CLOUD_APPLE_KEY");
  const smtp = text("LUKAS_CLOUD_SMTP_URL"), resend = text("LUKAS_CLOUD_RESEND_KEY");
  if (smtp && resend) throw Error("Set LUKAS_CLOUD_SMTP_URL or LUKAS_CLOUD_RESEND_KEY, not both");
  const mail = group(resend ? "LUKAS_CLOUD_RESEND_KEY" : "LUKAS_CLOUD_SMTP_URL", "LUKAS_CLOUD_MAIL_FROM");
  const news = group("LUKAS_CLOUD_NEWS_FROM", "LUKAS_CLOUD_NEWS_IMPRINT"), x = text("LUKAS_CLOUD_X_CLIENT");
  if (news && !mail) throw Error("LUKAS_CLOUD_NEWS_FROM needs LUKAS_CLOUD_MAIL_FROM and a way to send");
  const address = news || x ? need("LUKAS_CLOUD_ADDRESS").replace(/\/$/, "") : "";
  if (address && !/^https:\/\/[^/?#\s]+$/.test(address)) throw Error("LUKAS_CLOUD_ADDRESS must look like https://lukas.example.com");
  if (!x && text("LUKAS_CLOUD_X_SECRET")) throw Error("LUKAS_CLOUD_X_SECRET needs LUKAS_CLOUD_X_CLIENT");
  if (x && !/^[\w-]{10,200}$/.test(x)) throw Error("LUKAS_CLOUD_X_CLIENT is not a client ID of X");
  const secret = text("LUKAS_CLOUD_SECRET"), sealing = secret ? Buffer.from(secret, "base64") : undefined;
  if (sealing && sealing.length !== 32) throw Error("LUKAS_CLOUD_SECRET must be 32 random bytes in base64 (openssl rand -base64 32)");
  const computers = group("LUKAS_CLOUD_COMPUTER_TOKEN", "LUKAS_CLOUD_COMPUTER_ENVIRONMENT");
  const google = text("LUKAS_CLOUD_GOOGLE_CLIENT");
  if (google && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(google)) throw Error("LUKAS_CLOUD_GOOGLE_CLIENT is not a Google client ID");
  if (!apple && !mail && !google && !x) throw Error("Nobody could sign in. Configure Apple, Google, X or e-mail (see services/cloud/README.md)");

  const daily = Number(text("LUKAS_CLOUD_FREE_DAILY_USD") ?? 0.5);
  if (!Number.isFinite(daily) || daily < 0) throw Error("LUKAS_CLOUD_FREE_DAILY_USD must be an amount in USD");
  const amount = (name: string) => {
    const value = text(name);
    if (value === undefined) return;
    if (!(Number(value) > 0 && Number(value) <= 10_000)) throw Error(name + " must be an amount in USD");
    return Number(value) * 1_000_000;
  };
  const each = amount("LUKAS_CLOUD_INVITE_USD");
  const questions = Number(text("LUKAS_CLOUD_GUEST_QUESTIONS") ?? 0);
  if (!Number.isInteger(questions) || questions < 0 || questions > 100) throw Error("LUKAS_CLOUD_GUEST_QUESTIONS must be a number from 0 to 100");
  if (questions && !apple) throw Error("LUKAS_CLOUD_GUEST_QUESTIONS needs LUKAS_CLOUD_APPLE_KEY: Apple says whether a device has had its questions");
  const grants = new Map<string, PlanName>();
  for (const entry of (text("LUKAS_CLOUD_GRANTS") ?? "").split(",").filter((part) => part.trim())) {
    const [address, plan] = entry.split("=").map((part) => part.trim().toLowerCase());
    if (!address?.includes("@") || !isPlan(plan)) throw Error("LUKAS_CLOUD_GRANTS must look like name@example.com=pro");
    grants.set(address, plan);
  }
  const list = (name: string, fallback = "") => (text(name) ?? fallback).split(",").map((part) => part.trim()).filter(Boolean);
  const owners = new Set(list("LUKAS_CLOUD_OWNERS").map((address) => address.toLowerCase()));
  if ([...owners].some((address) => !address.includes("@"))) throw Error("LUKAS_CLOUD_OWNERS must be a list of e-mail addresses");
  // The same reviewed small-model default for video, Free, saving and side tasks.
  // Never override the explicit operator list or add a premium fallback.
  const small = text("ANTHROPIC_API_KEY") && !text("AI_INTEGRATIONS_OPENAI_API_KEY")
    ? "anthropic:claude-haiku-5-5" : "openai:gpt-6-luna";
  const store = text("LUKAS_CLOUD_STORE") === "1";
  if (text("LUKAS_CLOUD_STORE") && !store) throw Error("Expected LUKAS_CLOUD_STORE=1 or unset");
  if (store && owners.size) throw Error("Store builds cannot redeem private invitations");
  if (store && (google || x) && !apple) throw Error("Enable Apple alongside Google or X for the Store");
  const otherAI = text("LUKAS_CLOUD_OTHER_AI");
  if (otherAI && !/^[\p{L}\p{N} .,&()_-]{1,160}$/u.test(otherAI)) throw Error("Public AI names only");
  return {
    store, ...(otherAI ? { otherAI } : {}),
    port: Number(text("PORT") ?? 8080), databaseUrl: need("DATABASE_URL"), app: need("LUKAS_CLOUD_APP"),
    // Hosting panels often store a multi-line key with "\n" written out.
    ...(apple ? { apple: { team: apple[0], keyId: apple[1], key: apple[2].replaceAll("\\n", "\n") } } : {}),
    ...(questions ? { guests: { questions, address: (text("LUKAS_CLOUD_DEVICECHECK_URL") ?? "https://api.devicecheck.apple.com").replace(/\/$/, "") } } : {}),
    ...(text("LUKAS_CLOUD_PUSH_URL") ? { push: text("LUKAS_CLOUD_PUSH_URL")!.replace(/\/$/, "") } : {}),
    ...(google ? { google: { client: google } } : {}),
    ...(x ? { x: { client: x, address, ...(text("LUKAS_CLOUD_X_SECRET") ? { secret: text("LUKAS_CLOUD_X_SECRET") } : {}) } } : {}),
    ...(sealing ? { secret: sealing } : {}),
    ...(mail ? { mail: { [resend ? "resend" : "smtp"]: mail[0], from: mail[1] } } : {}),
    ...(news ? { news: { from: news[0], imprint: news[1].replaceAll("\\n", "\n"), address } } : {}),
    sandbox: text("LUKAS_CLOUD_SANDBOX") !== "off",
    videoModel: text("LUKAS_CLOUD_VIDEO_MODEL") ?? text("LUKAS_CLOUD_FREE_MODEL")?.split(",")[0]?.trim()
      ?? small,
    freeModels: list("LUKAS_CLOUD_FREE_MODEL", economy.join(",")),
    premiumModels: list("LUKAS_CLOUD_PREMIUM_MODEL", advanced.join(",")),
    freeDailyUsd: daily, grants, owners, invitations: { ...(each ? { each } : {}), together: amount("LUKAS_CLOUD_INVITES_USD") ?? 100_000_000 }, jobs: text("LUKAS_CLOUD_JOBS") === "on",
    ...(nimbleEnabled(env) && cloudModules(env.LUKAS_CLOUD_MODULES).has("web") ? { nimble: true } : {}),
    ...(formBrowser ? {formBrowser} : {}),
    ...(text("BRAVE_SEARCH_API_KEY") ? { braveKey: text("BRAVE_SEARCH_API_KEY") } : {}),
    ...(text("LUKAS_CLOUD_IDE") === "on" ? { ide: true } : {}),
    ...(computers ? { computers: { token: computers[0], environment: computers[1], region: text("LUKAS_CLOUD_COMPUTER_REGION") ?? "europe-west4-drams3a" } } : {}),
  };
}
