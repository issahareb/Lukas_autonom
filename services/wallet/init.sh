#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
password="$(cat /run/secrets/wallet_password)"
case "$password" in *[!A-Za-z0-9]*|'') exit 1 ;; esac
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v password="$password" <<'SQL'
CREATE ROLE wallet_runtime LOGIN PASSWORD :'password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
REVOKE ALL ON DATABASE wallet FROM PUBLIC;
GRANT CONNECT ON DATABASE wallet TO wallet_runtime;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO wallet_runtime;
CREATE TABLE lukas_wallet(
 id serial PRIMARY KEY, tenant_id text NOT NULL, revision uuid NOT NULL DEFAULT gen_random_uuid(),
 art text NOT NULL CHECK(art IN ('anmeldung','karte','adresse')), titel text NOT NULL, domain text, sitzung text,
 anzeige text NOT NULL DEFAULT '', geheim text NOT NULL, quelle text NOT NULL DEFAULT 'betreiber',
 zuletzt_benutzt timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,sitzung), CHECK(art <> 'anmeldung' OR (domain IS NOT NULL AND sitzung IS NOT NULL))
);
CREATE TABLE lukas_wallet_code(
 tenant_id text PRIMARY KEY,id int NOT NULL DEFAULT 1 CHECK(id=1),hash text NOT NULL,
 fehlversuche int NOT NULL DEFAULT 0,gesperrt_bis timestamptz,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wallet_receipts(
 tenant_id text NOT NULL,approval_id bigint NOT NULL,digest text NOT NULL,used_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,approval_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON lukas_wallet,lukas_wallet_code TO wallet_runtime;
GRANT SELECT, INSERT ON wallet_receipts TO wallet_runtime;
GRANT USAGE ON SEQUENCE lukas_wallet_id_seq TO wallet_runtime;
SQL
