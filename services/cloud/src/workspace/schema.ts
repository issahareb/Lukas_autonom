// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export const workspaceSchema = `
CREATE TABLE IF NOT EXISTS desk_options(
 person uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
 focus text NOT NULL DEFAULT '',
 nickname text NOT NULL DEFAULT '', profile_key uuid UNIQUE, topics text NOT NULL DEFAULT '',
 upkeep boolean NOT NULL DEFAULT false,
 serviced timestamptz);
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
CREATE INDEX IF NOT EXISTS desk_archive_person ON desk_archive(person,archived);
CREATE INDEX IF NOT EXISTS desk_due ON desk_options(serviced) WHERE upkeep;
CREATE INDEX IF NOT EXISTS desk_flows_person ON desk_flows(person,updated);
`;
