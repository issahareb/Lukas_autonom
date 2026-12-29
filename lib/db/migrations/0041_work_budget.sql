-- Monthly allowance for work that Lukas starts alone. The table stays empty
-- until the operator saves an amount, so an upgrade never starts spending.
CREATE TABLE IF NOT EXISTS "lukas_work_budget" (
  "id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
  "monthly_microusd" bigint,
  "daily_microusd" bigint,
  "rates" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "notice_key" text,
  "notice_id" integer,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "lukas_work_budget_single" CHECK ("id" = 1),
  CONSTRAINT "lukas_work_budget_amounts" CHECK ("monthly_microusd" >= 0 AND "daily_microusd" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_work_charges" (
  "id" uuid PRIMARY KEY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "held_microusd" bigint NOT NULL,
  "charged_microusd" bigint,
  "basis" text,
  "settled_at" timestamp with time zone,
  CONSTRAINT "lukas_work_charges_amounts" CHECK ("held_microusd" >= 0 AND "charged_microusd" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_work_charges_created_idx" ON "lukas_work_charges" USING btree ("created_at");
