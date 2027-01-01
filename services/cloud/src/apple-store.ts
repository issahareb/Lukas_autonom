// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Purchases in the App Store. The app shows its receipt, a text signed by Apple; Apple reports
 * renewals, cancellations and refunds by itself. Nothing here trusts the app: a purchase counts
 * only with a signature that leads to Apple's root certificate. The rules are the ones of Apple's
 * own server library (jws_verification.ts), without its online check of revoked certificates.
 */
import { X509Certificate } from "node:crypto";
import { compactVerify, decodeProtectedHeader } from "jose";
import type pg from "pg";
import type { Config } from "./config";
import { paidPeriod } from "./pool-policy";
import { inTransaction } from "./db";
import { PRODUCTS } from "./plans";

/** Apple Root CA - G3 from https://www.apple.com/certificateauthority/, valid until 2039. SHA-256:
 * 63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79 */
export const APPLE_ROOT = `-----BEGIN CERTIFICATE-----
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==
-----END CERTIFICATE-----`;

// Apple's own marks in the certificates, as they stand in the file: 1.2.840.113635.100.6.11.1 on
// the one that signs receipts, 1.2.840.113635.100.6.2.1 on the one above it.
const SIGNS_RECEIPTS = Buffer.from("060a2a864886f76364060b01", "hex");
const APPLE_INTERMEDIATE = Buffer.from("060a2a864886f76364060201", "hex");

export class NotFromApple extends Error {}
/** Belongs to somebody else who uses this service. */
export class AlreadyUsed extends Error {}

export async function readSigned(token: unknown, root: X509Certificate): Promise<Record<string, any>> {
  if (typeof token !== "string" || token.length > 100_000) throw new NotFromApple("No signed text");
  try {
    const { alg, x5c } = decodeProtectedHeader(token);
    if (alg !== "ES256" || !Array.isArray(x5c) || x5c.length !== 3) throw Error("Chain");
    const [leaf, middle] = x5c.slice(0, 2).map((text) => new X509Certificate(Buffer.from(String(text), "base64")));
    const chained = middle.verify(root.publicKey) && middle.issuer === root.subject && middle.ca &&
      leaf.verify(middle.publicKey) && leaf.issuer === middle.subject &&
      leaf.raw.includes(SIGNS_RECEIPTS) && middle.raw.includes(APPLE_INTERMEDIATE);
    if (!chained) throw Error("Not Apple's chain");
    const { payload } = await compactVerify(token, leaf.publicKey, { algorithms: ["ES256"] });
    const content = JSON.parse(new TextDecoder().decode(payload)) as Record<string, any>;
    // A receipt stays right after its certificate has run out. What counts is the day of the signature.
    const signed = Number(content.signedDate);
    if (!Number.isFinite(signed) || signed > Date.now() + 5 * 60_000 ||
        [leaf, middle, root].some((one) => signed < Date.parse(one.validFrom) || signed > Date.parse(one.validTo))) throw Error("Date");
    return content;
  } catch (error) {
    throw new NotFromApple(String(error));
  }
}

export class AppleStore {
  private readonly root: X509Certificate;
  constructor(private readonly pool: pg.Pool, private readonly config: Pick<Config, "app" | "sandbox">, root = APPLE_ROOT) {
    this.root = new X509Certificate(root);
  }

  /** `account` is who is signed in. A message from Apple itself has nobody signed in. */
  private async store(transaction: Record<string, any>, account?: string, renewal?: Record<string, any>): Promise<void> {
    const plan = PRODUCTS[String(transaction.productId)], original = String(transaction.originalTransactionId ?? "");
    if (transaction.bundleId !== this.config.app || !plan || !/^\d{1,40}$/.test(original)) throw new NotFromApple("Another app or product");
    if (transaction.environment !== "Production" && !(transaction.environment === "Sandbox" && this.config.sandbox)) throw new NotFromApple("Environment");
    // Only the buyer. Family sharing would give one payment to six people.
    if (transaction.inAppOwnershipType && transaction.inAppOwnershipType !== "PURCHASED") throw new NotFromApple("Shared purchase");
    // Apple keeps trying to charge the card for a while. Until then the plan goes on.
    const ends = Math.max(Number(transaction.expiresDate), Number(renewal?.gracePeriodExpiresDate) || 0);
    if (!Number.isFinite(ends)) throw new NotFromApple("No end");
    const revoked = Number(transaction.revocationDate) || null;
    await inTransaction(this.pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1))", [original]);
      await client.query("SELECT pg_advisory_xact_lock(726513912)");
      const { rows: [before] } = await client.query<{ account_id: string | null; signed_at: Date; paid_transaction:string|null }>("SELECT account_id, signed_at, paid_transaction FROM purchases WHERE original_id=$1", [original]);
      // The app writes the account into the purchase. It decides for a message that comes before the app does.
      const named = String(transaction.appAccountToken ?? "").toLowerCase();
      const buyer = named && (await client.query("SELECT 1 FROM accounts WHERE id::text=$1", [named])).rowCount ? named : undefined;
      if (account && (before?.account_id && before.account_id !== account || !before?.account_id && buyer && buyer !== account)) throw new AlreadyUsed();
      const owner = before?.account_id ?? account ?? buyer ?? null;
      // A late refund for a previous renewal only affects that purchase.
      // Keep a newer active purchase and its access window intact.
      if(revoked && transaction.transactionId && transaction.environment==="Production" &&
          (!before || before.paid_transaction!==String(transaction.transactionId) || before.signed_at.getTime()<=Number(transaction.signedDate))){
        const txn=String(transaction.transactionId);
        const changed=await client.query(`UPDATE pool_links SET revoked=true
          WHERE original_id=$1 AND txn=$2 RETURNING lot`,[original,txn]);
        if(changed.rowCount){
          await client.query("UPDATE pool_cache SET dirty=true");
          await client.query("DELETE FROM pool_service WHERE original_id=$1 AND transaction_id=$2",[original,txn]);
          if((await client.query("SELECT FROM purchases WHERE original_id=$1 AND paid_transaction<>$2",[original,txn])).rowCount) return;
        }
      }
      if (before && before.signed_at.getTime() > Number(transaction.signedDate)) {
        // Older news about a purchase we know. It can still say who it belongs to.
        if (!before.account_id && owner) await client.query("UPDATE purchases SET account_id=$2 WHERE original_id=$1", [original, owner]);
        return;
      }
      // A signed restore preserves the original transaction date. A missing price,
      // sandbox receipt or free trial cannot activate a referral.
      const current = paidPeriod(transaction);
      const first = Number(transaction.originalPurchaseDate);
      const paid = transaction.environment === "Production" && Number(transaction.price)>0 &&
        Number.isSafeInteger(first) && first>0 && first<=Number(transaction.signedDate) ? new Date(first) : null;
      await client.query(
        `INSERT INTO purchases(original_id,account_id,product,plan,environment,expires_at,revoked_at,renews,signed_at,first_paid_at,paid_from,paid_until,paid_transaction) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (original_id) DO UPDATE SET account_id=excluded.account_id, product=excluded.product, plan=excluded.plan, expires_at=excluded.expires_at,
           environment=excluded.environment,
           paid_from=excluded.paid_from,paid_until=excluded.paid_until,paid_transaction=excluded.paid_transaction,
           revoked_at=CASE WHEN purchases.signed_at=excluded.signed_at THEN coalesce(excluded.revoked_at,purchases.revoked_at)
                           ELSE excluded.revoked_at END, renews=coalesce(excluded.renews,purchases.renews), signed_at=excluded.signed_at, first_paid_at=coalesce(purchases.first_paid_at,excluded.first_paid_at)`,
        [original, owner, transaction.productId, plan, transaction.environment, new Date(ends), revoked && new Date(revoked),
          renewal ? renewal.autoRenewStatus === 1 : null, new Date(Number(transaction.signedDate)), paid, current?.from??null,current?.until??null,current?.transaction??(revoked && transaction.transactionId ? String(transaction.transactionId) : null)]);
      if(current && paid){
        await client.query(`INSERT INTO pool_service(original_id,transaction_id,starts_at,ends_at)
          VALUES($1,$2,$3,$4) ON CONFLICT(original_id,transaction_id)
          DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at`,
          [original,current.transaction,current.from,current.until]);
      }else if(transaction.transactionId){
        await client.query("DELETE FROM pool_service WHERE original_id=$1 AND transaction_id=$2",
          [original,String(transaction.transactionId)]);
      }
    });
  }

  /** The app shows a purchase, right after buying or when restoring. */
  async claim(account: string, signed: unknown): Promise<void> { await this.store(await readSigned(signed, this.root), account); }

  /** Apple reports a renewal, a cancellation, a refund. Anybody can call this address, only Apple can sign. */
  verifySigned(signed: unknown) { return readSigned(signed, this.root); }

  async notified(body: { signedPayload?: unknown }, handleSkill?: (transaction: Record<string,any>) => Promise<boolean>): Promise<void> {
    const message = await readSigned(body?.signedPayload, this.root);
    if (!message.data?.signedTransactionInfo) return;
    if (message.data.bundleId !== this.config.app) throw new NotFromApple("Another app");
    const renewal = message.data.signedRenewalInfo ? await readSigned(message.data.signedRenewalInfo, this.root) : undefined;
    const transaction = await this.verifySigned(message.data.signedTransactionInfo);
    if (handleSkill && await handleSkill(transaction)) return;
    await this.store(transaction, undefined, renewal);
  }
}
