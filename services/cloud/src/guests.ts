// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A few questions without signing in. Every answer costs real money, so "a few" has to hold for a
 * device and not for an installation: deleting the app and starting over gives nothing new.
 *
 * Apple keeps two bits per device for every developer (DeviceCheck). They survive a deleted app and
 * say nothing about who the person is. The first bit means "has had the questions". Only a genuine
 * device with this app gets a token that Apple accepts, so a script cannot open guests in a row.
 */
import { randomUUID } from "node:crypto";
import { importPKCS8, SignJWT } from "jose";
import type pg from "pg";
import type { Config } from "./config";
import { inTransaction } from "./db";
import { Refused, type Identity, type SignedIn } from "./identity";

export class Guests {
  constructor(private readonly pool: pg.Pool, private readonly identity: Identity, private readonly config: Config, private readonly fetcher: typeof fetch = fetch) {}

  /** Opens an account that nobody has signed in to. The questions of a device are given out once. */
  async enter(device: unknown): Promise<SignedIn> {
    const { questions } = this.config.guests ?? {};
    if (!questions) throw new Refused("invalid", 404);
    if (typeof device !== "string" || !/^[A-Za-z0-9+/=]{20,8192}$/.test(device)) throw new Refused("device");
    const known = await this.apple("query_two_bits", device);
    // For a device it has never seen, Apple answers with a sentence instead of the two bits.
    let bits: { bit0?: unknown; bit1?: unknown } = {};
    try { bits = Object(JSON.parse(known)); } catch { /* no bits yet */ }
    if (bits.bit0 === true) throw new Refused("guest", 403);
    // First the note, then the account: an error in between costs a sign-in, not money.
    await this.apple("update_two_bits", device, { bit0: true, bit1: bits.bit1 === true });
    return inTransaction(this.pool, (client) => this.identity.open(client, questions));
  }

  private async apple(call: string, device: string, more: object = {}): Promise<string> {
    const { apple, guests } = this.config;
    const token = await new SignJWT().setProtectedHeader({ alg: "ES256", kid: apple!.keyId }).setIssuer(apple!.team).setIssuedAt().sign(await importPKCS8(apple!.key, "ES256"));
    let answer: Response;
    try {
      answer = await this.fetcher(`${guests!.address}/v1/${call}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ device_token: device, transaction_id: randomUUID(), timestamp: Date.now(), ...more }),
      });
    } catch { throw new Refused("device", 502); }
    // 400 is a token Apple does not know. Everything else is a problem between this service and Apple.
    if (!answer.ok) throw new Refused("device", answer.status === 400 ? 403 : 502);
    return answer.text();
  }
}
