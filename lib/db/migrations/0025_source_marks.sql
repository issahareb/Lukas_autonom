-- Keep this idempotent on upgrades from drizzle push, as in 0016 and later.
CREATE TABLE IF NOT EXISTS "lukas_source_marks" (
  "scope" text PRIMARY KEY NOT NULL,
  "conversation_id" integer,
  "last_read" timestamp with time zone NOT NULL,
  CONSTRAINT "lukas_source_marks_conversation_id_lukas_conversations_id_fk"
    FOREIGN KEY ("conversation_id") REFERENCES "public"."lukas_conversations"("id")
    ON DELETE cascade ON UPDATE no action
);
