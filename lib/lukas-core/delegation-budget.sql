-- SPDX-License-Identifier: Apache-2.0
-- Optional opt-in after spend.sql. No data or rates are seeded.
-- The account includes the full value of all outstanding holds. A crash
-- retains unused funds until an operator has verified the crashed job.
CREATE TABLE IF NOT EXISTS lukas_delegation_holds (
  id uuid PRIMARY KEY,
  account_id text NOT NULL REFERENCES lukas_spend_accounts(id),
  original_microusd bigint NOT NULL CHECK (original_microusd > 0),
  remaining_microusd bigint NOT NULL CHECK (remaining_microusd BETWEEN 0 AND original_microusd),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
