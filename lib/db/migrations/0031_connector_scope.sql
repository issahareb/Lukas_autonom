ALTER TABLE "lukas_mcp_servers" ADD COLUMN IF NOT EXISTS "access_contract" jsonb;
--> statement-breakpoint
ALTER TABLE "lukas_approvals" ADD COLUMN IF NOT EXISTS "connector_scope" text;
