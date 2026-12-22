-- Curated Personal connectors. No executable modules or external callback URLs in the catalog.
CREATE TABLE IF NOT EXISTS lukas_personal_plugins (
  id text PRIMARY KEY,
  secret text,
  revision integer NOT NULL DEFAULT 0,
  state_digest text,
  verifier text,
  expires_at timestamptz,
  last_read timestamptz,
  rule jsonb,
  review jsonb,
  pending text,
  checked_at timestamptz,
  check_failed boolean
);
CREATE TABLE IF NOT EXISTS lukas_campaign_actions (
  id text PRIMARY KEY,
  provider text NOT NULL,
  account text NOT NULL,
  campaign text NOT NULL,
  operation text NOT NULL,
  detail jsonb NOT NULL,
  outcome text NOT NULL DEFAULT 'unknown',
  created_at timestamptz NOT NULL DEFAULT now()
);
