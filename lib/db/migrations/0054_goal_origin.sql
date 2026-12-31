-- Who wanted a goal: 'betreiber' or 'lukas'. Empty when nobody can say any more.
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS herkunft text NOT NULL DEFAULT '';--> statement-breakpoint
-- Lukas' own tool books its work the moment it creates a goal. Goals from the form or from "/ziel" have no such entry.
UPDATE lukas_goals g SET herkunft='lukas' WHERE herkunft='' AND EXISTS (
  SELECT 1 FROM lukas_ziel_arbeit a WHERE a.goal_id=g.id AND a.created_at BETWEEN g.created_at - interval '1 second' AND g.created_at + interval '10 seconds');
