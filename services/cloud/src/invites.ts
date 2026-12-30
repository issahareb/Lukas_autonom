// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * An invitation opens a new, empty Lukas with a paid plan for a few days. The code is the only key,
 * so nobody may guess, collect or read it anywhere:
 *
 *   100 random bits, so guessing is hopeless even without the limit per address,
 *   the database holds only its digest, and the list for the owner shows the note, never the code,
 *   it works once and only for two weeks, and the owner can take it back at any time,
 *   unknown, used, expired and taken back sound the same, so a try teaches nothing.
 *
 * What an invitation can cost has a ceiling: it uses the windows of its plan like a purchase does.
 */
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { inTransaction, type Db } from "./db";
import { Refused, type Identity, type SignedIn } from "./identity";
import { isPlan, type PlanName } from "./plans";
import { digest } from "./secrets";

/** Without I, L, O and U: nobody has to guess what a letter is. */
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_OPEN = 25, VALID_DAYS = 14;

export function newCode(): string {
  const letters = [...randomBytes(20)].map((byte) => LETTERS[byte & 31]).join("");
  return "LUKAS-" + letters.match(/.{5}/g)!.join("-");
}
/** The way people type and paste: small letters, spaces, an O for a zero. */
export function cleanCode(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 200) return;
  const letters = value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^LUKAS/, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return letters.length === 20 && [...letters].every((letter) => LETTERS.includes(letter)) ? letters : undefined;
}
const fingerprint = (code: string) => digest("invite:" + cleanCode(code));

export type Invite = { id: number; note: string; plan: PlanName; days: number; state: "open" | "active" | "ended"; until: string | null };

export class Invites {
  constructor(private readonly pool: pg.Pool, private readonly identity: Identity, private readonly owners: ReadonlySet<string>) {}

  /** Only an address that was proven counts. */
  async isOwner(account: string): Promise<boolean> {
    if (!this.owners.size) return false;
    const { rows } = await this.pool.query<{ subject: string }>("SELECT subject FROM identities WHERE account_id=$1 AND provider='email'", [account]);
    return rows.some((row) => this.owners.has(row.subject));
  }

  /** The code is in this answer and nowhere else afterwards. undefined: too many are open. */
  async create(input: { note?: unknown; plan?: unknown; days?: unknown }): Promise<{ code: string; invite: Invite } | undefined> {
    const note = (typeof input.note === "string" ? input.note.replace(/\p{C}/gu, " ").trim() : "").slice(0, 60);
    const plan = isPlan(input.plan) && input.plan !== "free" ? input.plan : "pro";
    const days = Number.isInteger(input.days) ? Math.min(31, Math.max(1, input.days as number)) : 7, code = newCode();
    return inTransaction(this.pool, async (client) => {
      // Two taps at the same moment must not slip past the limit together.
      await client.query("SELECT pg_advisory_xact_lock(726513902)");
      const made = await client.query<Row>(
        `INSERT INTO invites(digest,note,plan,days,expires_at) SELECT $1,$2,$3,$4,now()+make_interval(days=>$5)
           WHERE (SELECT count(*) FROM invites WHERE revoked_at IS NULL AND CASE WHEN redeemed_at IS NULL THEN expires_at ELSE ends_at END>now())<$6 RETURNING ${COLUMNS}`,
        [fingerprint(code), note, plan, days, VALID_DAYS, MAX_OPEN]);
      return made.rows[0] && { code, invite: shown(made.rows[0]) };
    });
  }
  async list(): Promise<Invite[]> {
    return (await this.pool.query<Row>(`SELECT ${COLUMNS} FROM invites ORDER BY id DESC LIMIT 200`)).rows.map(shown);
  }
  /** Also ends the days of somebody who already uses it. Their account stays, on the Free plan. */
  async revoke(id: number): Promise<boolean> {
    return !!(await this.pool.query("UPDATE invites SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1", [id])).rowCount;
  }

  /** Opens a new, empty account with nothing but the code. */
  enter(code: unknown): Promise<SignedIn> {
    return inTransaction(this.pool, async (client) => {
      const signedIn = await this.identity.open(client);
      await this.use(client, code, signedIn.account);
      return signedIn;
    });
  }
  /** For somebody who already has an account. */
  redeem(code: unknown, account: string): Promise<void> { return inTransaction(this.pool, (client) => this.use(client, code, account)); }

  private async use(client: Db, code: unknown, account: string): Promise<void> {
    const clean = cleanCode(code);
    const used = clean && await client.query(
      `UPDATE invites SET redeemed_at=now(), ends_at=now()+make_interval(days=>days), account_id=$2
         WHERE digest=$1 AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at>now()`, [fingerprint(clean), account]);
    if (!used || !used.rowCount) throw new Refused("invite");
    // The days begin with full windows, whatever the Free plan used before.
    await client.query("UPDATE accounts SET session_start=NULL, week_start=NULL WHERE id=$1", [account]);
  }
}

type Row = { id: number; note: string; plan: PlanName; days: number; expires_at: Date; revoked_at: Date | null; redeemed_at: Date | null; ends_at: Date | null };
const COLUMNS = "id,note,plan,days,expires_at,revoked_at,redeemed_at,ends_at";
function shown(row: Row): Invite {
  const end = row.redeemed_at ? row.ends_at! : row.expires_at, over = !!row.revoked_at || end.getTime() <= Date.now();
  return { id: row.id, note: row.note, plan: row.plan, days: row.days, state: over ? "ended" : row.redeemed_at ? "active" : "open", until: over ? null : end.toISOString() };
}
