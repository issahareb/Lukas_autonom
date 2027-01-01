// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export const workspaceSchema = `
CREATE TABLE IF NOT EXISTS desk_options(
 person uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
 research boolean NOT NULL DEFAULT false, focus text NOT NULL DEFAULT '',
 nickname text NOT NULL DEFAULT '', profile_key uuid UNIQUE, topics text NOT NULL DEFAULT '',
 upkeep boolean NOT NULL DEFAULT false, background boolean NOT NULL DEFAULT false,
 serviced timestamptz, language text NOT NULL DEFAULT 'de');
ALTER TABLE desk_options ADD COLUMN IF NOT EXISTS research boolean NOT NULL DEFAULT false;
ALTER TABLE desk_options ADD COLUMN IF NOT EXISTS background boolean NOT NULL DEFAULT false;
ALTER TABLE desk_options ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'de';
CREATE TABLE IF NOT EXISTS desk_trials(
 person uuid REFERENCES accounts ON DELETE CASCADE, trial text NOT NULL,
 arm text NOT NULL, entered timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(person,trial));
CREATE TABLE IF NOT EXISTS desk_events(
 person uuid,trial text, event text, at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(person,trial,event),
 FOREIGN KEY(person,trial) REFERENCES desk_trials ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS desk_links(
 id uuid PRIMARY KEY, person uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 title text NOT NULL, body text NOT NULL, expires timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS desk_links_person ON desk_links(person);
CREATE TABLE IF NOT EXISTS desk_rooms(
 id uuid PRIMARY KEY, creator uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 title text NOT NULL, notes text NOT NULL DEFAULT '', target int NOT NULL,
 version int NOT NULL DEFAULT 1, invite uuid UNIQUE, expiry timestamptz);
CREATE TABLE IF NOT EXISTS desk_members(
 room uuid REFERENCES desk_rooms ON DELETE CASCADE, person uuid REFERENCES accounts ON DELETE CASCADE,
 member_key uuid UNIQUE NOT NULL, PRIMARY KEY(room,person));
CREATE INDEX IF NOT EXISTS desk_members_person ON desk_members(person);
CREATE TABLE IF NOT EXISTS desk_tasks(
 id uuid PRIMARY KEY, room uuid NOT NULL REFERENCES desk_rooms ON DELETE CASCADE,
 text text NOT NULL, done boolean NOT NULL DEFAULT false, created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS desk_tasks_room ON desk_tasks(room);
CREATE TABLE IF NOT EXISTS desk_feed(
 id uuid PRIMARY KEY, person uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 title text NOT NULL, topic text NOT NULL, summary text NOT NULL, posted timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS desk_flows(
 id uuid PRIMARY KEY, person uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 title text NOT NULL, graph jsonb NOT NULL, version int NOT NULL DEFAULT 1,
 published text NOT NULL DEFAULT 'private' CHECK(published IN ('private','pending','listed')),
 updated timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS desk_flags(
 person uuid REFERENCES accounts ON DELETE CASCADE,
 flow uuid REFERENCES desk_flows ON DELETE CASCADE, PRIMARY KEY(person,flow));

CREATE TABLE IF NOT EXISTS desk_archive(
 id uuid PRIMARY KEY, person uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, text text NOT NULL,
 archived timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS desk_attempts(
 message int PRIMARY KEY REFERENCES messages ON DELETE CASCADE, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS desk_offers(
 id uuid PRIMARY KEY, creator uuid REFERENCES accounts ON DELETE SET NULL, source uuid UNIQUE
 REFERENCES learned_skills ON UPDATE CASCADE ON DELETE SET NULL, paid boolean NOT NULL,
 product text UNIQUE, active uuid, hidden boolean NOT NULL DEFAULT false, author_hidden boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS desk_editions(
 id uuid PRIMARY KEY, offer uuid NOT NULL REFERENCES desk_offers ON DELETE CASCADE,
 title text NOT NULL, summary text NOT NULL, steps text[] NOT NULL,
 submitted timestamptz NOT NULL DEFAULT now(), state text NOT NULL DEFAULT 'pending',
 CHECK(state IN ('pending','listed','rejected','old')));
CREATE UNIQUE INDEX IF NOT EXISTS desk_one_pending ON desk_editions(offer) WHERE state='pending';
CREATE TABLE IF NOT EXISTS desk_photos(
 id uuid PRIMARY KEY, edition uuid NOT NULL REFERENCES desk_editions ON DELETE CASCADE,
 position int NOT NULL, photo bytea NOT NULL, UNIQUE(edition,position));
CREATE TABLE IF NOT EXISTS desk_sales(
 environment text NOT NULL, original text NOT NULL, offer uuid NOT NULL REFERENCES desk_offers,
 buyer uuid REFERENCES accounts ON DELETE SET NULL, signed_ms bigint NOT NULL, revoked boolean NOT NULL,
 PRIMARY KEY(environment,original));
CREATE INDEX IF NOT EXISTS desk_customer ON desk_sales(buyer,offer);
CREATE TABLE IF NOT EXISTS desk_revenue(
 reference text PRIMARY KEY, offer uuid NOT NULL REFERENCES desk_offers, currency text NOT NULL,
 net_minor bigint NOT NULL, creator_minor bigint NOT NULL, platform_minor bigint NOT NULL,
 booked timestamptz NOT NULL DEFAULT now(), CHECK(net_minor=creator_minor+platform_minor));
-- NULL commission on pre-migration rows is the immutable historical 90/10 cohort.
CREATE TABLE IF NOT EXISTS desk_market_clock(
 singleton boolean PRIMARY KEY CHECK(singleton), launch_day text NOT NULL);
ALTER TABLE desk_revenue ADD COLUMN IF NOT EXISTS sale_day text;
ALTER TABLE desk_revenue ADD COLUMN IF NOT EXISTS commission_bps int CHECK(commission_bps IN (0,300,500,1000));
ALTER TABLE desk_revenue ADD COLUMN IF NOT EXISTS correction_of text REFERENCES desk_revenue(reference);
CREATE INDEX IF NOT EXISTS desk_revenue_cohort ON desk_revenue(offer,currency,commission_bps);
ALTER TABLE desk_editions ADD COLUMN IF NOT EXISTS target_eur int CHECK(target_eur BETWEEN 1 AND 99999999);
CREATE TABLE IF NOT EXISTS desk_web_orders(
 id uuid PRIMARY KEY, offer uuid NOT NULL REFERENCES desk_offers, edition uuid NOT NULL REFERENCES desk_editions,
 buyer uuid REFERENCES accounts ON DELETE SET NULL, seller uuid NOT NULL, profile text NOT NULL,
 environment text NOT NULL CHECK(environment IN ('Sandbox','Production')),
 created timestamptz NOT NULL DEFAULT now(), sale_day text NOT NULL,
 gross int NOT NULL CHECK(gross>0), commission_bps int NOT NULL CHECK(commission_bps IN (0,300,500)),
 platform int NOT NULL CHECK(platform>=0 AND platform<gross), processor_estimate int NOT NULL,
 polled timestamptz, provider text NOT NULL, payment text, seller_name text, version int NOT NULL DEFAULT 0,
 state text NOT NULL CHECK(state IN ('creating','open','paid','failed','reversed','review')),
 reversed int NOT NULL DEFAULT 0 CHECK(reversed>=0 AND reversed<=gross),
 UNIQUE(provider,environment,payment));
ALTER TABLE desk_web_orders ADD COLUMN IF NOT EXISTS seller_name text;
CREATE UNIQUE INDEX IF NOT EXISTS desk_web_once ON desk_web_orders(environment,buyer,offer)
 WHERE state IN ('creating','open','paid','review');
CREATE TABLE IF NOT EXISTS desk_web_movements(
 order_id uuid NOT NULL REFERENCES desk_web_orders, version int NOT NULL,
 gross_delta int NOT NULL, fee_delta int NOT NULL, reason text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(order_id,version));
CREATE TABLE IF NOT EXISTS desk_installs(
 person uuid REFERENCES accounts ON DELETE CASCADE, offer uuid REFERENCES desk_offers ON DELETE CASCADE,
 edition uuid NOT NULL REFERENCES desk_editions ON DELETE CASCADE,
 copy uuid UNIQUE REFERENCES learned_skills ON UPDATE CASCADE ON DELETE CASCADE,
 sync boolean NOT NULL DEFAULT false, PRIMARY KEY(person,offer));
CREATE TABLE IF NOT EXISTS desk_reports(
 person uuid REFERENCES accounts ON DELETE CASCADE, offer uuid REFERENCES desk_offers ON DELETE CASCADE,
 PRIMARY KEY(person,offer));
CREATE OR REPLACE FUNCTION desk_exclusivity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.scope<>'private' AND (EXISTS(SELECT FROM desk_offers WHERE source=OLD.id AND paid)
   OR EXISTS(SELECT FROM desk_installs i JOIN desk_offers o ON o.id=i.offer WHERE i.copy=OLD.id AND o.paid))
 THEN RAISE EXCEPTION 'Distribution requires the approved in-app product' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER desk_guard BEFORE UPDATE OF scope ON learned_skills FOR EACH ROW EXECUTE FUNCTION desk_exclusivity();
CREATE OR REPLACE FUNCTION desk_remove_creator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE desk_offers SET author_hidden=true WHERE creator=OLD.id;
 DELETE FROM desk_offers WHERE creator=OLD.id AND NOT EXISTS(SELECT FROM desk_sales WHERE offer=desk_offers.id)
   AND NOT EXISTS(SELECT FROM desk_revenue WHERE offer=desk_offers.id)
   AND NOT EXISTS(SELECT FROM desk_web_orders WHERE offer=desk_offers.id);
 DELETE FROM desk_offers WHERE creator=OLD.id AND NOT paid;
 DELETE FROM desk_editions WHERE offer IN (SELECT id FROM desk_offers WHERE creator=OLD.id)
   AND state IN ('pending','rejected');
 DELETE FROM desk_photos WHERE edition IN (SELECT e.id FROM desk_editions e JOIN desk_offers o ON e.offer=o.id WHERE o.creator=OLD.id);
 RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER desk_delete BEFORE DELETE ON accounts FOR EACH ROW EXECUTE FUNCTION desk_remove_creator();
CREATE INDEX IF NOT EXISTS desk_archive_person ON desk_archive(person,archived);
CREATE INDEX IF NOT EXISTS desk_due ON desk_options(serviced) WHERE upkeep;
CREATE INDEX IF NOT EXISTS desk_flows_person ON desk_flows(person,updated);
`;
