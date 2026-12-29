-- Upgrade a single-owner installation without changing IDs or ciphertext.
-- Never run the pre-scope API against this schema after adding another tenant.
ALTER TABLE lukas_wallet ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'personal',
  ADD COLUMN IF NOT EXISTS revision uuid NOT NULL DEFAULT gen_random_uuid();
--> statement-breakpoint
DROP INDEX IF EXISTS lukas_wallet_sitzung_idx;
CREATE UNIQUE INDEX lukas_wallet_sitzung_idx ON lukas_wallet (tenant_id, sitzung);
--> statement-breakpoint
ALTER TABLE lukas_wallet_code ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'personal',
  DROP CONSTRAINT IF EXISTS lukas_wallet_code_pkey, ADD PRIMARY KEY (tenant_id);
--> statement-breakpoint
ALTER TABLE lukas_approvals ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'personal';
--> statement-breakpoint
-- Refresh on all changes to the identity or contents, including non-API writes.
CREATE FUNCTION public.lukas_wallet_revision() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  NEW.revision := gen_random_uuid();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER lukas_wallet_revision BEFORE UPDATE OF
  tenant_id, id, art, titel, domain, sitzung, anzeige, geheim, quelle, revision
ON lukas_wallet FOR EACH ROW EXECUTE FUNCTION public.lukas_wallet_revision();
