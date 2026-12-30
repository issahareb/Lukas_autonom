// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Everything the service needs to know from outside. A sign-in that is only half configured is a
 * start error: a button that fails for every user is worse than a service that does not start.
 */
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
  /** The OAuth client of the iPhone app. It has no secret. */
  google?: { client: string };
  mail?: { smtp: string; from: string };
  /** Purchases from TestFlight and from Apple's reviewers. They cost nothing. */
  sandbox: boolean;
  /** The model of the Free plan and who takes over if it does not answer. */
  freeModels: string[];
  /** What all free accounts together may cost per day. */
  freeDailyUsd: number;
  /** Accounts with a plan that nobody pays for: address to plan. */
  grants: ReadonlyMap<string, PlanName>;
  /** Who may invite others: proven addresses. */
  owners: ReadonlySet<string>;
  /** Questions without signing in, once per device. Needs the Apple key, with DeviceCheck switched on for it. */
  guests?: { questions: number; address: string };
  /** For demanding tasks of the paid plans. The first one whose provider is connected answers. */
  premiumModels: string[];
  braveKey?: string;
  /** Where the computers of the paying accounts run: a Railway environment for them alone, and a token that is only valid there. */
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
  const apple = group("LUKAS_CLOUD_APPLE_TEAM", "LUKAS_CLOUD_APPLE_KEY_ID", "LUKAS_CLOUD_APPLE_KEY");
  const mail = group("LUKAS_CLOUD_SMTP_URL", "LUKAS_CLOUD_MAIL_FROM");
  const computers = group("LUKAS_CLOUD_COMPUTER_TOKEN", "LUKAS_CLOUD_COMPUTER_ENVIRONMENT");
  const google = text("LUKAS_CLOUD_GOOGLE_CLIENT");
  if (google && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(google)) throw Error("LUKAS_CLOUD_GOOGLE_CLIENT is not a Google client ID");
  if (!apple && !mail && !google) throw Error("Nobody could sign in. Configure Apple, Google or e-mail (see services/cloud/README.md)");

  const daily = Number(text("LUKAS_CLOUD_FREE_DAILY_USD") ?? 5);
  if (!Number.isFinite(daily) || daily < 0) throw Error("LUKAS_CLOUD_FREE_DAILY_USD must be an amount in USD");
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
  const store = text("LUKAS_CLOUD_STORE") === "1";
  if (text("LUKAS_CLOUD_STORE") && !store) throw Error("Expected LUKAS_CLOUD_STORE=1 or unset");
  if (store && owners.size) throw Error("Store builds cannot redeem private invitations");
  if (store && google && !apple) throw Error("Enable Apple alongside Google for the Store");
  const otherAI = text("LUKAS_CLOUD_OTHER_AI");
  if (otherAI && !/^[\p{L}\p{N} .,&()_-]{1,160}$/u.test(otherAI)) throw Error("Public AI names only");
  return {
    store, ...(otherAI ? { otherAI } : {}),
    port: Number(text("PORT") ?? 8080), databaseUrl: need("DATABASE_URL"), app: need("LUKAS_CLOUD_APP"),
    // Hosting panels often store a multi-line key with "\n" written out.
    ...(apple ? { apple: { team: apple[0], keyId: apple[1], key: apple[2].replaceAll("\\n", "\n") } } : {}),
    ...(questions ? { guests: { questions, address: (text("LUKAS_CLOUD_DEVICECHECK_URL") ?? "https://api.devicecheck.apple.com").replace(/\/$/, "") } } : {}),
    ...(google ? { google: { client: google } } : {}),
    ...(mail ? { mail: { smtp: mail[0], from: mail[1] } } : {}),
    sandbox: text("LUKAS_CLOUD_SANDBOX") !== "off",
    freeModels: list("LUKAS_CLOUD_FREE_MODEL", "openai:gpt-6-luna"),
    premiumModels: list("LUKAS_CLOUD_PREMIUM_MODEL", "anthropic:claude-opus-5-6,openai:gpt-6.3-astra"),
    freeDailyUsd: daily, grants, owners,
    ...(text("BRAVE_SEARCH_API_KEY") ? { braveKey: text("BRAVE_SEARCH_API_KEY") } : {}),
    ...(computers ? { computers: { token: computers[0], environment: computers[1], region: text("LUKAS_CLOUD_COMPUTER_REGION") ?? "europe-west4-drams3a" } } : {}),
  };
}
