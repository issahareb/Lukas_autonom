-- A goal can have somebody responsible and a rhythm. Without a plan nothing
-- changes: Lukas picks the goal up between conversations, as before.
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS agent text;
--> statement-breakpoint
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS plan jsonb;
--> statement-breakpoint
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS zeitzone text NOT NULL DEFAULT 'Europe/Berlin';
--> statement-breakpoint
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS naechster_lauf timestamp with time zone;
--> statement-breakpoint
ALTER TABLE lukas_goals ADD COLUMN IF NOT EXISTS letzter_lauf timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lukas_goals_faellig_idx ON lukas_goals (naechster_lauf) WHERE plan IS NOT NULL;
--> statement-breakpoint
-- What a run for a goal brought. Goes with the goal.
CREATE TABLE IF NOT EXISTS lukas_ziel_berichte (
  id serial PRIMARY KEY,
  goal_id integer NOT NULL REFERENCES lukas_goals(id) ON DELETE CASCADE,
  agent text,
  status text NOT NULL,
  text text NOT NULL,
  erreicht text NOT NULL DEFAULT '',
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lukas_ziel_berichte_goal_idx ON lukas_ziel_berichte (goal_id, id);
--> statement-breakpoint
ALTER TABLE lukas_subagents ADD COLUMN IF NOT EXISTS farbe text NOT NULL DEFAULT 'eis';
--> statement-breakpoint
ALTER TABLE lukas_subagents ADD COLUMN IF NOT EXISTS profil text;
--> statement-breakpoint
ALTER TABLE lukas_subagents ADD COLUMN IF NOT EXISTS vorschlaege jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
-- Conversations with one or several agents. Lukas takes part under the name "lukas".
CREATE TABLE IF NOT EXISTS lukas_gruppen (
  id serial PRIMARY KEY,
  name text NOT NULL,
  mitglieder jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS lukas_gruppen_nachrichten (
  id serial PRIMARY KEY,
  gruppe_id integer NOT NULL REFERENCES lukas_gruppen(id) ON DELETE CASCADE,
  von text NOT NULL,
  name text NOT NULL DEFAULT '',
  text text NOT NULL,
  fehler boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lukas_gruppen_nachrichten_gruppe_idx ON lukas_gruppen_nachrichten (gruppe_id, id);
