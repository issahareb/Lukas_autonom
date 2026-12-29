-- One Personal installation has one owner. No raw CSV, account credentials or tracking identifiers.
CREATE TABLE IF NOT EXISTS "lukas_home_metrics" (
  "feed" text PRIMARY KEY,
  "snapshot" jsonb,
  "received_at" timestamptz,
  "token_digest" text,
  "source_time" bigint,
  "revision" integer NOT NULL DEFAULT 0
);
