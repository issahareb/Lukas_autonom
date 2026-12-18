// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// This is an admission policy. Authorization and model budgets are separate.
export function accountLimit(value) {
  if (value === undefined || value === "unlimited") return null;
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("ENTERPRISE_ACCOUNT_LIMIT must be a positive integer or unlimited");
  return Number(value);
}

export class AccountLimitReached extends Error {
  constructor() {
    super("Enterprise account limit reached");
  }
}

// Reserve the owner seat even during credential rotation. An unused trial
// already owns its seat, so first sign-in cannot increase this count.
export async function countedAccounts(query) {
  const { rows } = await query(
    `SELECT count(*)::int AS used FROM enterprise_users
     WHERE id='owner' OR (active AND (expires_at>now() OR (trial_48h AND activated_at IS NULL)))`,
  );
  return rows[0].used;
}

export function accountChanges(transaction, limit) {
  return (change) => transaction(async (client) => {
    if (limit === null) return change(client);
    // One lock across app replicas. Read under READ COMMITTED after obtaining
    // the lock. A lower operator limit must still allow edits and deactivation.
    await client.query("SELECT pg_advisory_xact_lock(7162038)");
    const query = client.query.bind(client);
    const before = await countedAccounts(query);
    const result = await change(client);
    if ((await countedAccounts(query)) > Math.max(before, limit))
      throw new AccountLimitReached();
    return result;
  });
}
