-- Marks a file Lukas made himself (motion video) with the models behind it.
-- Uploads keep NULL. Nothing is changed in existing rows.
ALTER TABLE lukas_attachments ADD COLUMN IF NOT EXISTS origin jsonb;
