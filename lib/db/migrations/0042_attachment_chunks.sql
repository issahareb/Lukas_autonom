-- Large videos stay in the same private database as their parent.
CREATE TABLE IF NOT EXISTS "lukas_attachment_chunks" (
  "attachment_id" integer NOT NULL REFERENCES "lukas_attachments"("id") ON DELETE CASCADE,
  "part" integer NOT NULL,
  "data" text NOT NULL,
  PRIMARY KEY ("attachment_id", "part")
);
