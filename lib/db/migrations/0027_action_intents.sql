-- Also safe on installations originally bootstrapped by drizzle-kit push.
CREATE TABLE IF NOT EXISTS "lukas_action_intents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "approval_id" integer NOT NULL UNIQUE REFERENCES "lukas_approvals"("id"),
  "scope" text NOT NULL,
  "principal" text NOT NULL,
  "payload_hash" text NOT NULL,
  "effect_key" text NOT NULL,
  "provider_key" uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE,
  "revision_of" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_action_intent_scope" ON "lukas_action_intents" ("scope","principal");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_action_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "intent_id" uuid NOT NULL REFERENCES "lukas_action_intents"("id"),
  "action_id" integer NOT NULL UNIQUE REFERENCES "lukas_aktionen"("id"),
  "ordinal" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "lukas_attempt_ordinal" UNIQUE("intent_id","ordinal")
);
