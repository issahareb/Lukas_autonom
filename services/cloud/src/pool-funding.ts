// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export const fundingSchema = `
-- One source may be referenced by several overlapping transactions.
-- Debits survive account deletion; restoring the same receipt reuses its slot.
CREATE TABLE IF NOT EXISTS pool_lots (
 id bigserial PRIMARY KEY, starts timestamptz NOT NULL, ends timestamptz NOT NULL,
 owner uuid REFERENCES accounts ON DELETE SET NULL, used bigint NOT NULL DEFAULT 0 CHECK(used>=0),
 opening numeric, CHECK(starts<ends));
CREATE INDEX IF NOT EXISTS pool_lot_owner ON pool_lots(owner,ends);
CREATE TABLE IF NOT EXISTS pool_links (
 original_id text NOT NULL, txn text NOT NULL, part int NOT NULL,
 lot bigint NOT NULL REFERENCES pool_lots, lo timestamptz NOT NULL, hi timestamptz NOT NULL,
 revoked boolean NOT NULL DEFAULT false, PRIMARY KEY(original_id,txn,part));
CREATE INDEX IF NOT EXISTS pool_link_lot ON pool_links(lot);
CREATE TABLE IF NOT EXISTS pool_attempts (
 token text PRIMARY KEY, fingerprint text NOT NULL, reservation bigint UNIQUE NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE IF NOT EXISTS pool_risks (
 ref text PRIMARY KEY, subject text NOT NULL, service_at timestamptz NOT NULL,
 amount bigint NOT NULL CHECK(amount>0), cleared_by text UNIQUE);
ALTER TABLE pool_risks ADD COLUMN IF NOT EXISTS operator_computer boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS pool_risk_subject ON pool_risks(subject) WHERE cleared_by IS NULL;
CREATE INDEX IF NOT EXISTS pool_open_risks ON pool_risks(amount) WHERE cleared_by IS NULL;
CREATE INDEX IF NOT EXISTS pool_pending ON pool_periods(pending_delta) WHERE pending_delta>0;
CREATE INDEX IF NOT EXISTS pool_owner_time ON charges(account_id,at) INCLUDE(micros) WHERE paid;
CREATE INDEX IF NOT EXISTS pool_legacy ON purchases(expires_at) WHERE environment='Production'
  AND revoked_at IS NULL AND (paid_transaction IS NULL OR paid_from IS NULL OR paid_until IS NULL);
CREATE TABLE IF NOT EXISTS pool_waiters (
 account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
 until_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS pool_wait_time ON pool_waiters(until_at);
CREATE TABLE IF NOT EXISTS pool_cache (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), dirty boolean NOT NULL DEFAULT true,
 as_of timestamptz, until_at timestamptz, rate numeric, applied numeric, members int DEFAULT 0,
 leaving int DEFAULT 0, spent bigint DEFAULT 0, kept bigint DEFAULT 0, floor_amount bigint DEFAULT 0);
INSERT INTO pool_cache DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS pool_live (
 account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE, lot bigint UNIQUE NOT NULL REFERENCES pool_lots,
 starts timestamptz NOT NULL, ends timestamptz NOT NULL, own bigint NOT NULL,
 available bigint NOT NULL, leaving boolean NOT NULL);
CREATE INDEX IF NOT EXISTS pool_available ON pool_live(ends,lot) WHERE available>0;
-- NULL lot means actual cost in excess of funded capacity. Such debt is paid
-- from the next available credits before any new work is admitted.
CREATE TABLE IF NOT EXISTS pool_draws (
 seq bigserial PRIMARY KEY, charge_id bigint NOT NULL, lot bigint REFERENCES pool_lots,
 amount bigint NOT NULL CHECK(amount>0));
CREATE INDEX IF NOT EXISTS pool_draw_charge ON pool_draws(charge_id,seq);
CREATE INDEX IF NOT EXISTS pool_draw_lot ON pool_draws(lot,seq);
CREATE INDEX IF NOT EXISTS pool_uncovered ON pool_draws(seq) WHERE lot IS NULL;

CREATE OR REPLACE FUNCTION pool_register(p purchases) RETURNS void LANGUAGE plpgsql AS $$
DECLARE i int; parts int; a timestamptz; b timestamptz; k bigint; anchor_time timestamp;
BEGIN
 IF p.revoked_at IS NOT NULL THEN
   UPDATE pool_links SET revoked=true WHERE original_id=p.original_id
     AND (txn=p.paid_transaction OR (p.paid_transaction IS NULL AND hi>p.revoked_at AND lo<=p.revoked_at));
   RETURN;
 END IF;
 IF p.environment<>'Production' OR p.account_id IS NULL OR p.paid_from IS NULL OR
    p.paid_until IS NULL OR p.paid_transaction IS NULL OR p.first_paid_at IS NULL OR
    p.paid_from>=p.paid_until THEN RETURN; END IF;
 parts:=CASE WHEN right(p.product,5)='.year' THEN 12 ELSE 1 END;
 anchor_time:=p.paid_from AT TIME ZONE 'UTC';
 FOR i IN 0..(parts-1) LOOP
   a:=(anchor_time+make_interval(months=>i)) AT TIME ZONE 'UTC';
   b:=CASE WHEN i+1=parts THEN p.paid_until ELSE
      least(p.paid_until,(anchor_time+make_interval(months=>i+1)) AT TIME ZONE 'UTC') END;
   EXIT WHEN b<=a;
   SELECT lot INTO k FROM pool_links WHERE original_id=p.original_id AND txn=p.paid_transaction AND part=i;
   IF k IS NULL THEN
     SELECT id INTO k FROM pool_lots WHERE owner=p.account_id AND starts<b AND ends>a
        ORDER BY starts,id LIMIT 1;
   END IF;
   IF k IS NULL THEN
     INSERT INTO pool_lots(starts,ends,owner) VALUES(a,b,p.account_id) RETURNING id INTO k;
   ELSE
     UPDATE pool_lots SET owner=p.account_id,starts=least(starts,a),ends=greatest(ends,b) WHERE id=k;
   END IF;
   INSERT INTO pool_links(original_id,txn,part,lot,lo,hi) VALUES(p.original_id,p.paid_transaction,i,k,a,b)
     ON CONFLICT(original_id,txn,part) DO UPDATE SET lo=excluded.lo,hi=excluded.hi,revoked=false;
 END LOOP;
 IF p.first_paid_at<=clock_timestamp() AND p.paid_from<=clock_timestamp()
    AND least(p.paid_until,p.expires_at)>clock_timestamp() THEN
    INSERT INTO pool_activation DEFAULT VALUES ON CONFLICT DO NOTHING;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION pool_purchase_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' AND OLD.environment='Production' AND OLD.account_id IS NOT NULL
    AND OLD.paid_transaction IS NOT NULL AND OLD.revoked_at IS NULL
    AND OLD.paid_from<=clock_timestamp() AND OLD.first_paid_at<=clock_timestamp()
    AND OLD.paid_until>clock_timestamp() AND OLD.expires_at>clock_timestamp() THEN
   INSERT INTO pool_activation DEFAULT VALUES ON CONFLICT DO NOTHING;
 END IF;
 IF TG_OP<>'DELETE' THEN PERFORM pool_register(NEW); END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER pool_link_purchase AFTER INSERT OR UPDATE ON purchases
 FOR EACH ROW EXECUTE FUNCTION pool_purchase_sync();
CREATE OR REPLACE FUNCTION pool_dirty() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE pool_cache SET dirty=true WHERE NOT dirty;
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER pool_dirty_buyers AFTER INSERT OR UPDATE OR DELETE ON purchases
 FOR EACH STATEMENT EXECUTE FUNCTION pool_dirty();
CREATE OR REPLACE TRIGGER pool_dirty_rates AFTER UPDATE OR DELETE ON pool_periods
 FOR EACH STATEMENT EXECUTE FUNCTION pool_dirty();

-- A future renewal notification must not prematurely issue new credit.
CREATE OR REPLACE FUNCTION pool_members_at(t timestamptz)
 RETURNS TABLE(account_id uuid,lot bigint,starts timestamptz,ends timestamptz,leaving boolean)
 LANGUAGE sql STABLE AS $$
 SELECT DISTINCT ON (b.account_id) b.account_id,l.id,l.starts,l.ends,b.leaving
 FROM pool_buyers(t) b JOIN purchases p ON p.account_id=b.account_id
 JOIN pool_links x ON x.original_id=p.original_id AND x.txn=p.paid_transaction
 JOIN pool_lots l ON l.id=x.lot AND l.owner=b.account_id
 WHERE NOT x.revoked AND x.lo<=t AND t<x.hi AND p.revoked_at IS NULL
 AND p.environment='Production' AND p.first_paid_at<=t AND p.expires_at>t
 AND p.paid_from<=t AND p.paid_until>t
 ORDER BY b.account_id,l.starts,l.id
$$;

-- Cache the 75% floor per active service month. Journal triggers update only
-- the affected member. A membership/rate change or a timed boundary rebuilds it.
CREATE OR REPLACE FUNCTION pool_own(c charges,signum integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE before_amount bigint; f bigint; delta bigint:=signum*c.micros;
BEGIN
 SELECT own INTO before_amount FROM pool_live WHERE account_id=c.account_id AND c.at>=starts AND c.at<ends;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT floor_amount INTO f FROM pool_cache;
 UPDATE pool_live SET own=own+delta WHERE account_id=c.account_id;
 UPDATE pool_cache SET kept=kept+greatest(0,f-before_amount-delta)-greatest(0,f-before_amount);
END $$;

CREATE OR REPLACE FUNCTION pool_move(k bigint,delta bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 UPDATE pool_lots SET used=used+delta WHERE id=k;
 UPDATE pool_live SET available=available-delta WHERE lot=k;
 IF FOUND THEN UPDATE pool_cache SET spent=spent+delta; END IF;
END $$;
CREATE OR REPLACE FUNCTION pool_debit(cid bigint,who uuid,amount_due bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE k bigint; v bigint; due bigint:=amount_due;
BEGIN
 WHILE due>0 LOOP
   SELECT lot,least(due,available) INTO k,v FROM pool_live
      WHERE account_id=who AND available>0;
   IF NOT FOUND THEN
     SELECT lot,least(due,available) INTO k,v FROM pool_live
       WHERE available>0 ORDER BY ends,lot LIMIT 1;
   END IF;
   IF NOT FOUND THEN
     INSERT INTO pool_draws(charge_id,amount) VALUES(cid,due);
     RETURN;
   END IF;
   INSERT INTO pool_draws(charge_id,lot,amount) VALUES(cid,k,v);
   PERFORM pool_move(k,v);
   due:=due-v;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION pool_refund(cid bigint,amount_back bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d record; v bigint; rest bigint:=amount_back;
BEGIN
 FOR d IN SELECT * FROM pool_draws WHERE charge_id=cid ORDER BY (lot IS NULL) DESC,seq DESC LOOP
   EXIT WHEN rest=0;
   v:=least(rest,d.amount);
   IF d.lot IS NOT NULL THEN PERFORM pool_move(d.lot,-v); END IF;
   IF d.amount=v THEN DELETE FROM pool_draws WHERE seq=d.seq;
   ELSE UPDATE pool_draws SET amount=amount-v WHERE seq=d.seq; END IF;
   rest:=rest-v;
 END LOOP;
END $$;

-- Items replacing a reservation share its funding identity. Settle the net
-- difference once so a late item never reopens a closed month's full hold.
CREATE OR REPLACE FUNCTION pool_delta(cid bigint,who uuid,d bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF d<0 THEN PERFORM pool_refund(cid,-d);
 ELSIF d>0 THEN
   IF EXISTS(SELECT FROM pool_cache WHERE NOT dirty AND until_at>clock_timestamp()) THEN
     PERFORM pool_debit(cid,who,d);
   ELSE
     INSERT INTO pool_draws(charge_id,amount) VALUES(cid,d);
   END IF;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION pool_account_charge() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE delta bigint:=0; cid bigint; who uuid;
BEGIN
 IF TG_OP<>'INSERT' AND OLD.paid AND NOT OLD.operator_computer THEN
   PERFORM pool_own(OLD,-1);
   delta:=-OLD.micros;
   cid:=coalesce(OLD.reservation,OLD.id); who:=OLD.account_id;
 END IF;
 IF TG_OP<>'DELETE' AND NEW.paid AND NOT NEW.operator_computer THEN
   PERFORM pool_own(NEW,1);
   delta:=delta+NEW.micros;
   cid:=coalesce(NEW.reservation,NEW.id); who:=NEW.account_id;
 END IF;
 IF delta<>0 AND coalesce(current_setting('cloud.replacing_hold',true),'')<>cid::text THEN
   PERFORM pool_delta(cid,who,delta);
 END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER pool_funding AFTER INSERT OR UPDATE OR DELETE ON charges
 FOR EACH ROW EXECUTE FUNCTION pool_account_charge();

-- A refund invalidates its funding, even when the recipient no longer has
-- an account. A normal expiry leaves prior allocations intact.
CREATE OR REPLACE FUNCTION pool_refresh(t timestamptz,fx numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d record; f bigint; ceiling bigint; deadline timestamptz; smallest numeric;
BEGIN
 IF NOT EXISTS(SELECT FROM pool_cache WHERE NOT dirty AND as_of<=t AND t<until_at AND rate=fx) THEN
   DELETE FROM pool_live;
   INSERT INTO pool_live(account_id,lot,starts,ends,own,available,leaving)
    SELECT b.account_id,b.lot,b.starts,b.ends,coalesce((SELECT sum(c.micros) FROM charges c
      WHERE c.paid AND NOT c.operator_computer AND c.account_id=b.account_id AND c.at>=b.starts AND c.at<b.ends),0),0,b.leaving
    FROM pool_members_at(t) b;
   IF FOUND THEN INSERT INTO pool_activation DEFAULT VALUES ON CONFLICT DO NOTHING; END IF;
   UPDATE pool_lots l SET opening=least(fx,l.opening,p.rate,p.actual_rate)
    FROM pool_live b LEFT JOIN pool_periods p ON p.month=date_trunc('month',b.starts AT TIME ZONE 'UTC')::date
    WHERE b.lot=l.id;
   SELECT least(fx,min(l.opening)) INTO smallest FROM pool_lots l JOIN pool_live b ON b.lot=l.id;
   ceiling:=floor(floor(8000000*smallest)*9/10);
   f:=ceil(ceiling*0.75);
   -- Redistribute only uncovered principal. Lower FX and revoked contributions
   -- turn the excess into outstanding debt exactly once.
   FOR d IN SELECT l.id,l.used,CASE WHEN b.lot IS NULL THEN 0 ELSE ceiling END AS allowed
    FROM pool_lots l LEFT JOIN pool_live b ON b.lot=l.id
    WHERE l.used>0 AND ((b.lot IS NOT NULL AND l.used>ceiling) OR
       NOT EXISTS(SELECT FROM pool_links x WHERE x.lot=l.id AND NOT x.revoked)) LOOP
     -- Split newest draws, never discard the reservation/charge key.
     DECLARE e record; excess bigint:=d.used-d.allowed; piece bigint;
     BEGIN
       FOR e IN SELECT * FROM pool_draws WHERE lot=d.id ORDER BY seq DESC LOOP
         EXIT WHEN excess<=0;
         piece:=least(excess,e.amount);
         IF piece=e.amount THEN UPDATE pool_draws SET lot=NULL WHERE seq=e.seq;
         ELSE
           UPDATE pool_draws SET amount=amount-piece WHERE seq=e.seq;
           INSERT INTO pool_draws(charge_id,amount) VALUES(e.charge_id,piece);
         END IF;
         excess:=excess-piece;
       END LOOP;
       UPDATE pool_lots SET used=d.allowed WHERE id=d.id;
     END;
   END LOOP;
   UPDATE pool_live b SET available=ceiling-l.used FROM pool_lots l WHERE l.id=b.lot;
   SELECT least(
     (date_trunc('month',t AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC',
     (SELECT min(lo) FROM pool_links WHERE lo>t AND NOT revoked),
     (SELECT min(hi) FROM pool_links WHERE hi>t AND NOT revoked),
     (SELECT min(expires_at) FROM purchases WHERE expires_at>t AND revoked_at IS NULL),
     (SELECT min(first_paid_at) FROM purchases WHERE first_paid_at>t)
   ) INTO deadline;
   UPDATE pool_cache SET dirty=false,as_of=t,until_at=deadline,rate=fx,applied=smallest,floor_amount=f,
     members=(SELECT count(*) FROM pool_live),leaving=(SELECT count(*) FROM pool_live WHERE leaving),
     spent=(SELECT coalesce(sum(ceiling-available),0) FROM pool_live),
     kept=(SELECT coalesce(sum(greatest(0,f-own)),0) FROM pool_live);
 END IF;
 IF EXISTS(SELECT FROM pool_live WHERE available>0) THEN
   FOR d IN SELECT seq,charge_id,amount FROM pool_draws WHERE lot IS NULL ORDER BY seq LOOP
     EXIT WHEN NOT EXISTS(SELECT FROM pool_live WHERE available>0);
     DELETE FROM pool_draws WHERE seq=d.seq;
     PERFORM pool_debit(d.charge_id,NULL,d.amount);
   END LOOP;
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS pool_link_start ON pool_links(lo) WHERE NOT revoked;
CREATE INDEX IF NOT EXISTS pool_link_end ON pool_links(hi) WHERE NOT revoked;
CREATE INDEX IF NOT EXISTS pool_purchase_end ON purchases(expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS pool_purchase_first ON purchases(first_paid_at);
CREATE INDEX IF NOT EXISTS pool_gap_open ON pool_meter_gaps(amount) WHERE resolved_at IS NULL;
DO $$
DECLARE r purchases;
BEGIN
 INSERT INTO pool_migrations VALUES(2) ON CONFLICT DO NOTHING;
 IF FOUND THEN
   FOR r IN SELECT * FROM purchases WHERE paid_transaction IS NOT NULL ORDER BY paid_from LOOP
     PERFORM pool_register(r);
   END LOOP;
   -- No free reset at migration. Keep outstanding older holds and debit the
   -- current reporting month plus any still-open paid period crossing it.
   INSERT INTO pool_draws(charge_id,amount)
    SELECT coalesce(reservation,id),micros FROM charges WHERE paid AND NOT operator_computer AND micros>0 AND
      (held OR estimated OR at>=least((date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
        (SELECT min(starts) FROM pool_lots WHERE starts<=now() AND ends>now())));
 END IF;
END $$;
`;
