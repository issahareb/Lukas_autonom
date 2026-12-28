-- Old grants cannot attest to the new policy. Keep historical evidence intact.
ALTER TABLE "lukas_approvals" ADD COLUMN IF NOT EXISTS "policy_revision" text;
--> statement-breakpoint
UPDATE "lukas_approvals" SET status='expired', verbleibend=0
WHERE policy_revision IS NULL AND status IN ('pending','allowed');
