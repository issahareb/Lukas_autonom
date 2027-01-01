// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// No customer content or external identifiers in the aggregate or settlement journal.
export const poolSchema = `
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS paid_from timestamptz,
 ADD COLUMN IF NOT EXISTS paid_until timestamptz, ADD COLUMN IF NOT EXISTS paid_transaction text;
CREATE INDEX IF NOT EXISTS pool_current ON purchases(paid_until,account_id)
 WHERE environment='Production' AND revoked_at IS NULL AND paid_from IS NOT NULL;
ALTER TABLE charges ADD COLUMN IF NOT EXISTS settled_at timestamptz,
 ADD COLUMN IF NOT EXISTS reservation bigint, ADD COLUMN IF NOT EXISTS position integer;
CREATE UNIQUE INDEX IF NOT EXISTS pool_positions ON charges(reservation,position) WHERE reservation IS NOT NULL;
CREATE OR REPLACE FUNCTION pool_buyers(t timestamptz)
 RETURNS TABLE(account_id uuid,leaving boolean) LANGUAGE sql STABLE AS $$
 SELECT p.account_id,bool_and(p.renews IS FALSE AND p.paid_until <
     ((date_trunc('month',t AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC'))
 FROM purchases p WHERE p.account_id IS NOT NULL AND p.environment='Production' AND p.revoked_at IS NULL
   AND p.first_paid_at<=t AND p.expires_at>t AND p.paid_transaction IS NOT NULL
   AND p.paid_from<=t AND p.paid_until>t GROUP BY p.account_id
$$;

CREATE TABLE IF NOT EXISTS pool_service (
 original_id text NOT NULL REFERENCES purchases(original_id) ON DELETE CASCADE,
 transaction_id text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 PRIMARY KEY(original_id,transaction_id), CHECK(starts_at<ends_at));
CREATE INDEX IF NOT EXISTS pool_service_end ON pool_service(ends_at);
CREATE TABLE IF NOT EXISTS pool_adjustments (
 event_key text PRIMARY KEY, digest text NOT NULL, charge_id bigint NOT NULL,
 difference bigint NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE IF NOT EXISTS pool_receipts (
 reservation bigint PRIMARY KEY, digest text NOT NULL, service_at timestamptz NOT NULL,
 settled_at timestamptz NOT NULL DEFAULT clock_timestamp(), reserved bigint NOT NULL, actual bigint NOT NULL,
 conflict boolean NOT NULL DEFAULT false);
CREATE INDEX IF NOT EXISTS pool_conflicts ON pool_receipts(reservation) WHERE conflict;
CREATE TABLE IF NOT EXISTS pool_periods (
 month date PRIMARY KEY, rate numeric NOT NULL CHECK(rate BETWEEN 0.1 AND 10),
 -- Extra exposure only, never re-enter a hold or a booked invoice here.
 pending_delta bigint NOT NULL DEFAULT 0 CHECK(pending_delta>=0),
 actual_rate numeric CHECK(actual_rate BETWEEN 0.1 AND 10));
CREATE TABLE IF NOT EXISTS pool_totals (
 month date NOT NULL, owner_key text NOT NULL, spend bigint NOT NULL, held bigint NOT NULL,
 estimated bigint NOT NULL, PRIMARY KEY(month,owner_key));
CREATE INDEX IF NOT EXISTS pool_open_months ON pool_totals(month) WHERE held>0 OR estimated>0;
CREATE TABLE IF NOT EXISTS pool_migrations (version integer PRIMARY KEY);
-- A missing last reading must remain visible after shutdown and account removal.
CREATE TABLE IF NOT EXISTS pool_meter_gaps (
 generation uuid PRIMARY KEY, since timestamptz NOT NULL DEFAULT clock_timestamp(),
 amount bigint NOT NULL CHECK(amount>=0), resolved_at timestamptz);
ALTER TABLE computers ADD COLUMN IF NOT EXISTS meter_generation uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS idle_hold bigint,
 ADD COLUMN IF NOT EXISTS metered_at timestamptz;
ALTER TABLE charges ADD COLUMN IF NOT EXISTS awaiting_meter uuid;
-- A real expense, explicitly outside subscription funding. Do not reclassify history.
ALTER TABLE charges ADD COLUMN IF NOT EXISTS operator_computer boolean NOT NULL DEFAULT false
  CHECK (NOT operator_computer OR (paid AND model='computer' AND pot='strong'));
ALTER TABLE pool_meter_gaps ADD COLUMN IF NOT EXISTS operator_computer boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS operator_computer_time ON charges(at) INCLUDE(micros,held,estimated)
  WHERE operator_computer;
CREATE INDEX IF NOT EXISTS pool_unread ON charges(awaiting_meter) WHERE awaiting_meter IS NOT NULL AND held;

CREATE OR REPLACE FUNCTION pool_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT coalesce(nullif(current_setting('cloud.budget_at',true),'')::timestamptz,now())
$$;
CREATE OR REPLACE FUNCTION pool_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(726513912);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER pool_purchase_change BEFORE INSERT OR UPDATE OR DELETE ON purchases
 FOR EACH STATEMENT EXECUTE FUNCTION pool_lock();
CREATE OR REPLACE TRIGGER pool_remove BEFORE DELETE ON accounts FOR EACH STATEMENT EXECUTE FUNCTION pool_lock();
CREATE OR REPLACE TRIGGER pool_policy_change BEFORE INSERT OR UPDATE OR DELETE ON pool_periods
 FOR EACH STATEMENT EXECUTE FUNCTION pool_lock();

CREATE OR REPLACE FUNCTION pool_apply(c charges, signum integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF NOT c.paid OR c.operator_computer THEN RETURN; END IF;
 INSERT INTO pool_totals(month,owner_key,spend,held,estimated)
 VALUES(date_trunc('month',c.at AT TIME ZONE 'UTC')::date,coalesce(c.account_id::text,''),signum*c.micros,
   CASE WHEN c.held THEN signum*c.micros ELSE 0 END,
   CASE WHEN c.estimated AND NOT c.held THEN signum*c.micros ELSE 0 END)
 ON CONFLICT(month,owner_key) DO UPDATE SET spend=pool_totals.spend+excluded.spend,
   held=pool_totals.held+excluded.held,estimated=pool_totals.estimated+excluded.estimated;
 -- Do not retain orphaned account IDs in reporting tables.
 DELETE FROM pool_totals WHERE month=date_trunc('month',c.at AT TIME ZONE 'UTC')::date
   AND owner_key=coalesce(c.account_id::text,'') AND spend=0 AND held=0 AND estimated=0;
END $$;
CREATE OR REPLACE FUNCTION pool_rollup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN PERFORM pool_apply(OLD,-1); END IF;
 IF TG_OP<>'DELETE' THEN PERFORM pool_apply(NEW,1); END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER pool_charge_insert BEFORE INSERT ON charges
 FOR EACH ROW WHEN (NEW.paid) EXECUTE FUNCTION pool_lock();
CREATE OR REPLACE TRIGGER pool_journal_change BEFORE UPDATE OR DELETE ON charges
 FOR EACH STATEMENT EXECUTE FUNCTION pool_lock();
CREATE OR REPLACE TRIGGER pool_journal AFTER INSERT OR UPDATE OR DELETE ON charges
 FOR EACH ROW EXECUTE FUNCTION pool_rollup();
-- Installed under openDb's migration lock and the table locks acquired by ALTER.
DO $$ BEGIN
 INSERT INTO pool_migrations VALUES(1) ON CONFLICT DO NOTHING;
 IF FOUND THEN
   INSERT INTO pool_totals
    SELECT date_trunc('month',at AT TIME ZONE 'UTC')::date,coalesce(account_id::text,''),
      sum(micros),coalesce(sum(micros) FILTER(WHERE held),0),
      coalesce(sum(micros) FILTER(WHERE estimated AND NOT held),0)
    FROM charges WHERE paid AND NOT operator_computer GROUP BY 1,2 HAVING sum(micros)<>0;
 END IF;
END $$;
`;
