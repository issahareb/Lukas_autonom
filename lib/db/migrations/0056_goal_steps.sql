-- The sections of a goal: who does what, in which order, and how far it is. Empty: nobody has divided it yet.
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS schritte jsonb;--> statement-breakpoint
-- What Lukas needs to know from the operator before he can go on, with the answers.
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS fragen jsonb NOT NULL DEFAULT '[]'::jsonb;--> statement-breakpoint
-- Which section a report belongs to, counted from 1. Empty: the goal as a whole.
ALTER TABLE lukas_ziel_berichte ADD COLUMN IF NOT EXISTS schritt integer;
