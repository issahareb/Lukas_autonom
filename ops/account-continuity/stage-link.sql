-- SPDX-License-Identifier: AGPL-3.0-only
-- Run by a trusted operator on Personal only, in a NEW session after a verified
-- restore and private review. TWO temporary tables must be supplied in that session.
-- This transaction can never enable a new link. It refuses to modify an active one.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='60s';
LOCK TABLE personal_link.binding, personal_link.review IN SHARE ROW EXCLUSIVE MODE;
DO $stage$
DECLARE
  target record;
  expected bigint;
BEGIN
  SELECT * INTO STRICT target FROM pg_temp.link_target;
  IF target.source_id IS NULL OR target.account_id IS NULL OR target.address IS NULL
     OR target.source_id=target.account_id OR target.address<>lower(btrim(target.address))
     OR target.approved_count IS NULL OR target.approved_count<1 THEN
    RAISE EXCEPTION 'Missing target proof'; END IF;
  SELECT count(*) INTO expected FROM pg_temp.link_items;
  IF expected<>target.approved_count OR EXISTS (
     SELECT FROM pg_temp.link_items i LEFT JOIN personal_link.candidates c
       ON (c.kind,c.origin,c.fingerprint)=(i.kind,i.origin,i.fingerprint)
     WHERE c.origin IS NULL
  ) THEN RAISE EXCEPTION 'Missing or changed source version'; END IF;
  INSERT INTO personal_link.binding(source_id,account_id,address)
    VALUES(target.source_id,target.account_id,target.address) ON CONFLICT(singleton) DO NOTHING;
  IF NOT EXISTS (SELECT FROM personal_link.binding
      WHERE source_id=target.source_id AND account_id=target.account_id AND address=target.address AND NOT enabled)
    THEN RAISE EXCEPTION 'Active or different binding'; END IF;
  INSERT INTO personal_link.review(source_id,account_id,address,kind,origin,fingerprint)
    SELECT target.source_id,target.account_id,target.address,kind,origin,fingerprint FROM pg_temp.link_items
    ON CONFLICT DO NOTHING;
  IF (SELECT count(*) FROM personal_link.review)<>expected OR EXISTS (
    SELECT kind,origin,fingerprint FROM personal_link.review
    EXCEPT SELECT kind,origin,fingerprint FROM pg_temp.link_items
  ) THEN RAISE EXCEPTION 'Review differs, preserve prior decisions'; END IF;
END $stage$;
COMMIT;
