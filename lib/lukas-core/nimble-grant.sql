-- SPDX-License-Identifier: Apache-2.0
-- Provision explicitly, once per dedicated Nimble workspace. Every process
-- using that workspace must use this same database, including after key
-- rotation. Running this file again never replenishes an existing balance.
BEGIN;
CREATE SCHEMA IF NOT EXISTS lukas_research;
CREATE TABLE IF NOT EXISTS lukas_research.nimble_grant (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  active boolean NOT NULL DEFAULT false,
  hard_stop_confirmed boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  requests_left integer NOT NULL DEFAULT 0 CHECK (requests_left BETWEEN 0 AND 1250000),
  agents_left integer NOT NULL DEFAULT 0 CHECK (agents_left BETWEEN 0 AND 12500),
  microusd_left bigint NOT NULL DEFAULT 0 CHECK (microusd_left BETWEEN 0 AND 2500000000),
  search_max_microusd bigint NOT NULL DEFAULT 0 CHECK (search_max_microusd BETWEEN 0 AND 2500000000),
  extract_max_microusd bigint NOT NULL DEFAULT 0 CHECK (extract_max_microusd BETWEEN 0 AND 2500000000),
  template_max_microusd bigint NOT NULL DEFAULT 0 CHECK (template_max_microusd BETWEEN 0 AND 2500000000),
  agent_max_microusd bigint NOT NULL DEFAULT 0 CHECK (agent_max_microusd BETWEEN 0 AND 2500000000)
);
COMMIT;

-- No automatic insert or upsert. An operator supplies the actual expiry,
-- remaining balances (net of outstanding usage) and worst-case cost of each
-- allowed operation in millionths of a US dollar. Keep unknown prices at 0.
-- Only set hard_stop_confirmed after Nimble has disabled all paid overage
-- and automatic top-ups. Keep active false until configuration is complete.
-- An immediate stop for new reservations, preserving every balance:
-- UPDATE lukas_research.nimble_grant SET active = false WHERE singleton;
-- The runtime role needs USAGE on lukas_research, SELECT on this table and
-- UPDATE on active, requests_left, agents_left and microusd_left only.
