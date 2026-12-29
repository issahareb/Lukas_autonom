-- SPDX-License-Identifier: Apache-2.0
-- Provision separately per trusted database. No accounts or rates are seeded.
BEGIN;
CREATE TABLE lukas_spend_accounts (
  id text PRIMARY KEY,
  limit_microusd bigint NOT NULL CHECK (limit_microusd >= 0),
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd BETWEEN 0 AND limit_microusd),
  expires_at timestamptz NOT NULL,
  active boolean NOT NULL DEFAULT false
);
CREATE TABLE lukas_spend_routes (
  account_id text REFERENCES lukas_spend_accounts(id),
  provider text NOT NULL,
  model text NOT NULL,
  max_output_tokens integer NOT NULL CHECK (max_output_tokens > 0),
  maximum_microusd bigint NOT NULL CHECK (maximum_microusd > 0),
  PRIMARY KEY (account_id, provider, model)
);
CREATE TABLE lukas_spend_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id text NOT NULL REFERENCES lukas_spend_accounts(id),
  provider text NOT NULL,
  model text NOT NULL,
  reserved_microusd bigint NOT NULL CHECK (reserved_microusd > 0),
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMIT;
