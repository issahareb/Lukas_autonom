-- A message can be a question about a notice. The number stays when the notice
-- is gone. Existing messages keep NULL.
ALTER TABLE lukas_messages ADD COLUMN IF NOT EXISTS notice_id integer;
--> statement-breakpoint
-- Websites connected in the dashboard. The key is part of the public page code
-- and only names the website. It never opens a private route.
CREATE TABLE IF NOT EXISTS lukas_websites (
  id serial PRIMARY KEY,
  domain text NOT NULL UNIQUE,
  key text NOT NULL UNIQUE,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
