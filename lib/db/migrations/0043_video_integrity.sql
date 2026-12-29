-- Existing uploads have no reference digest. Never invent one on upgrade.
ALTER TABLE "lukas_attachments" ADD COLUMN IF NOT EXISTS "video_sha256" text;
--> statement-breakpoint
ALTER TABLE "lukas_attachment_chunks" ADD COLUMN IF NOT EXISTS "chunk_sha256" text;
