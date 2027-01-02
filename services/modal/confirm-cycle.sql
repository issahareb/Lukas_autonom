-- SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
-- SPDX-License-Identifier: AGPL-3.0-only
-- Run manually in psql connected to the Cloud database, only after confirming
-- the provider limits. This records an attestation. It cannot change Modal.
\set ON_ERROR_STOP on
\prompt 'Modal source (workspace and optional environment suffix): ' source
\prompt 'Current cycle start from Modal (ISO timestamp with offset): ' cycle_start
\prompt 'Current cycle end from Modal (ISO timestamp with offset): ' cycle_end
\prompt 'Confirmed usage limit before credits, micro-USD (max 30000000): ' usage_cap
\prompt 'Confirmed net spend limit, micro-USD (must be 0): ' spend_cap
\prompt 'Remaining free compute after builds and outstanding costs, micro-USD: ' available
BEGIN;
SELECT pg_advisory_xact_lock(726513947);
-- The constraints reject positive net spend, expired or overlapping periods,
-- and an allowance exceeding either the usage cap or the included $30.
INSERT INTO cloud.modal_cycles(source,starts,ends,usage_limit_micros,spend_limit_micros,allowance_micros)
VALUES (:'source', :'cycle_start'::timestamptz, :'cycle_end'::timestamptz,
        :'usage_cap'::int, :'spend_cap'::int, :'available'::int);
COMMIT;
