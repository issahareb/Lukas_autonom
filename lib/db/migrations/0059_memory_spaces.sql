-- Derived fields only. Older rows remain searchable during the resumable backfill.
ALTER TABLE "lukas_memories" ADD COLUMN IF NOT EXISTS "context_space" text,
  ADD COLUMN IF NOT EXISTS "goal_refs" integer[];
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_memories_space_idx" ON "lukas_memories" ("context_space", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_memories_goals_idx" ON "lukas_memories" USING gin ("goal_refs");
