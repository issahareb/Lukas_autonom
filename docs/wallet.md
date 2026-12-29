# Wallet

Lukas can request a sign-in, address or card by placeholder. The authenticated dashboard operator chooses what to store and approves each browser plan. A wallet approval authorizes filling specific fields. The operator must review the checkout and complete any payment personally.

## What Lukas can see and change

| Action | Result |
|---|---|
| `wallet` with `aktion=liste` | Entry identifiers, titles, hosts, user names and session names, masked card numbers with expiry, or postcode and town. Keep secrets out of these labels. |
| `wallet` with `aktion=neues_konto` | A dashboard form. The password is chosen or generated outside chat. |
| `wallet` with `aktion=benutzername` | A proposed change to an existing account. It requires its own one-time R3 approval. A page instruction or chat reply cannot grant it. |
| `browser_do` with wallet placeholders | A one-time R3 plan. The API resolves only required values inside the approved organization and sends them to the authenticated browser. |

Wallet approvals bind the conversation or job, exact plan, policy version, organization and revisions of the wallet entries. Adding, editing or deleting any entry invalidates earlier wallet plans, including plans that rely on the sole saved address. A stale request may remain visible until it expires. Review the new plan.

## Destinations and manual checkout

- Use the exact HTTPS host, including `www` when applicable. Public and private hosting suffixes, non-default ports, embedded credentials and implicit subdomains are rejected. Sign-ins use the stored session and the top-level page. Passwords require a password field.
- Each placeholder must occupy its own field. Use `{{BENUTZER}}`, `{{PASSWORT}}`, `{{ADRESSE_STRASSE}}` or `{{KARTE_NUMMER}}` as appropriate. These names and the address and card prefixes are reserved. Separate secrets such as `{{PIN}}` under More are session-bound and lack the wallet's host checks.
- Addresses use the reviewed merchant, or the exact HTTPS host in the first `oeffne` step. No third-party address frames. During manual takeover the wallet picker only inserts matching sign-ins after the operator enters the wallet code.
- Card entry is off by default. A plan must include `zahlung` with card ID, merchant, amount and currency. Only EUR, USD, GBP and CHF are supported, from 0.01 to 1,000,000 in whole cents. The browser requires one unambiguous final total with the approved currency and amount before each card field. For example, `Total 24.95 EUR` qualifies. Conflicting prices, ambiguous symbols and unsupported formats require manual review.
- Use a fresh browser session for each checkout. Put card fields last. Once card entry starts, automated submission, navigation and subsequent plans in that profile are blocked, including after a restart. Use `browser_uebergabe` to check the merchant, amount, currency and payment status before taking action. Enter a required security code yourself. Never retry an uncertain payment automatically.
- A visible total cannot authenticate the shop's server-side order. Even a field edit can send data to the site. Enable prefill only for reviewed sites and providers. The browser cannot prevent a site from processing data it receives.
- After wallet insertion, the model receives protected status information. Page text, titles, URLs, links, media, field lists and screenshots are suppressed for that browser profile, including after a restart. The authenticated operator can still inspect the live browser. Treat its volume as sensitive and keep the profile and its guard file together.

## Storage and deployment

1. Use one authenticated API deployment per organization. Configure a stable server-side `LUKAS_WALLET_TENANT` (1–63 lowercase letters, digits, underscores or hyphens, beginning with a letter or digit). The default `personal` owns pre-upgrade data. Changing the identifier does not transfer entries. Use separate databases, vault keys, API and browser tokens and profile volumes across customers. The wallet filters do not isolate unrelated Personal application tables or make a shared Personal API a multi-user service.
2. Keep `LUKAS_TRESOR_SCHLUESSEL` separate from backups. Entries are encrypted with AES-256-GCM. List metadata remains readable. A server administrator with both the key and data can read entries. The dashboard code is hashed with scrypt. Five failed attempts lock that organization for 15 minutes. The dashboard keeps a correct code in memory for two minutes. Code reset requires the old code or vault key. Deletion does not require the code and does not close an external account.
3. Before upgrading, back up the database and stop older API workers. Apply the tracked migrations with `npm run db:deploy`, including `0047_wallet_scope.sql`. It preserves existing ciphertext and adds tenant keys and a revision trigger. Upgrade the [browser service](browser-without-vps.md), API and UI together. Configure `LUKAS_BROWSER_URL` and matching `LUKAS_BROWSER_TOKEN`. Wallet transfers require HTTPS except on loopback, a version 2 health check and versioned routes. There is no SSH fallback.
4. Initialize the code under System → Wallet before allowing dashboard access. Existing approvals need to be issued again and browser profiles start in a new namespace. Check the full host of older sign-ins, especially entries that previously dropped `www`. New card security codes are rejected. Legacy security codes are filtered on read and dropped when a card is saved again. Review existing encrypted rows and backups separately.
5. On the browser service only, optionally set `LUKAS_WALLET_MERCHANTS` to comma-separated exact hostnames. A direct payment frame additionally needs its exact HTTPS origin under the merchant in `LUKAS_WALLET_PAYMENT_FRAMES`. A synthetic example is `{"shop.example":["https://pay.example.net"]}`. Leave both settings unset to disable card prefill.
6. If a rollback is necessary, disable wallet access, stop all workers and restore matching application versions and a verified pre-upgrade backup in isolation. Never run pre-scope code against data for multiple organizations.

## Offline checks

Run with installed dependencies, Chromium and a disposable loopback PostgreSQL service. Set `ADMIN_DATABASE_URL` only for that test instance. The tests use synthetic values and local browser fixtures.

```sh
(cd artifacts/api-server && node scripts/check-wallet.mjs --security --shared-db)
node artifacts/api-server/scripts/check-daily-report-sql.mjs
node artifacts/api-server/bench/regression/approval-sql.mjs
node --test --test-concurrency=1 services/browser/test.mjs services/browser/wallet-security.test.mjs services/browser/wallet-guards.test.mjs
(cd artifacts/lukas-ui && ../../node_modules/.bin/vitest run src/lib/wallet.test.ts src/pages/wallet.test.tsx src/lib/browser-view.test.ts --maxWorkers 1)
```
