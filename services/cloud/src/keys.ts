// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * An account may bring its own key of an AI provider. Then its provider bills the person directly, and
 * the limits of the plans do not count for the models. Web search and the computer stay with the plan,
 * because the operator pays for those.
 *
 * The key is stored encrypted and never comes back out: the app sees its last four characters.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { chosenRoute, type ModelRoute } from "@workspace/lukas-core/model/model-router";
import type { Db } from "./db";

export const OWN = {
  openai: { name: "OpenAI", looks: /^sk-(?!ant-)[\w-]{20,300}$/, check: "https://api.openai.com/v1/models", small: "gpt-6-luna", usual: "gpt-6.1-terra", strong: "gpt-6.2-sol" },
  anthropic: { name: "Anthropic", looks: /^sk-ant-[\w-]{20,300}$/, check: "https://api.anthropic.com/v1/models?limit=1", small: "claude-haiku-5-5", usual: "claude-sonnet-5-6", strong: "claude-opus-5-6" },
} as const;
export type OwnProvider = keyof typeof OWN;
export const isOwnProvider = (value: unknown): value is OwnProvider => typeof value === "string" && Object.hasOwn(OWN, value);
export type OwnKey = { provider: OwnProvider; key: string };

/** Why a key was not taken. */
export class KeyRefused extends Error { constructor(readonly reason: "looks" | "refused" | "away") { super(reason); } }

export class Keys {
  constructor(private readonly db: Db, private readonly secret: Buffer | undefined, private readonly fetcher: typeof fetch = fetch) {}
  get enabled(): boolean { return !!this.secret; }

  private seal(id: string, text: string): string {
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", this.secret!, iv).setAAD(Buffer.from(id));
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }
  private open(id: string, sealed: string): string {
    const all = Buffer.from(sealed, "base64"), cipher = createDecipheriv("aes-256-gcm", this.secret!, all.subarray(0, 12)).setAAD(Buffer.from(id));
    cipher.setAuthTag(all.subarray(12, 28));
    return Buffer.concat([cipher.update(all.subarray(28)), cipher.final()]).toString("utf8");
  }

  async list(account: string) {
    if (!this.secret) return [];
    const { rows } = await this.db.query<{ provider: OwnProvider; hint: string; since: Date }>("SELECT provider, hint, created_at AS since FROM own_keys WHERE account_id=$1 ORDER BY created_at DESC, provider", [account]);
    return rows.map((row) => ({ ...row, name: OWN[row.provider].name }));
  }

  /** Asks the provider for the list of its models. That is free and proves the key. */
  async save(account: string, provider: OwnProvider, value: unknown): Promise<void> {
    const key = typeof value === "string" ? value.trim() : "", { looks, check } = OWN[provider];
    if (!looks.test(key)) throw new KeyRefused("looks");
    const answer = await this.fetcher(check, { redirect: "error", signal: AbortSignal.timeout(10_000), headers: provider === "openai" ? { authorization: "Bearer " + key } : { "x-api-key": key, "anthropic-version": "2023-06-01" } }).catch(() => undefined);
    await answer?.body?.cancel().catch(() => undefined);
    if (answer?.status === 401) throw new KeyRefused("refused");
    // 403: a key for certain models only may not read the list, and works all the same.
    if (!answer || !answer.ok && answer.status !== 403) throw new KeyRefused("away");
    const id = randomUUID();
    await this.db.query(`INSERT INTO own_keys(id,account_id,provider,sealed,hint) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT (account_id,provider) DO UPDATE SET id=excluded.id, sealed=excluded.sealed, hint=excluded.hint, created_at=now()`, [id, account, provider, this.seal(id, key), key.slice(-4)]);
  }

  async remove(account: string, provider: OwnProvider): Promise<void> { await this.db.query("DELETE FROM own_keys WHERE account_id=$1 AND provider=$2", [account, provider]); }

  /** The key this account works with: the one that was added last. */
  async of(account: string): Promise<OwnKey | undefined> {
    if (!this.secret) return;
    const { rows: [row] } = await this.db.query<{ id: string; provider: OwnProvider; sealed: string }>("SELECT id, provider, sealed FROM own_keys WHERE account_id=$1 ORDER BY created_at DESC, provider LIMIT 1", [account]);
    return row && { provider: row.provider, key: this.open(row.id, row.sealed) };
  }
}

export const ownRoute = (own: OwnKey, size: "small" | "usual" | "strong"): ModelRoute =>
  chosenRoute(`${own.provider}:${OWN[own.provider][size]}`, size === "small" ? "fast" : size === "usual" ? "general" : "reasoning");
