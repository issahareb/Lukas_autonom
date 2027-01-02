-- SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
-- SPDX-License-Identifier: AGPL-3.0-only

CREATE TABLE IF NOT EXISTS lukas_active_chats (
 conversation_id integer PRIMARY KEY REFERENCES lukas_conversations(id) ON DELETE CASCADE,
 question_id integer NOT NULL REFERENCES lukas_messages(id) ON DELETE CASCADE,
 turn_key text NOT NULL, holder text NOT NULL, options jsonb NOT NULL,
 cancelled boolean NOT NULL DEFAULT false, due timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lukas_active_chats_due ON lukas_active_chats(due);
