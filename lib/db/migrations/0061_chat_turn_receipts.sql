-- SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
-- SPDX-License-Identifier: AGPL-3.0-only

ALTER TABLE lukas_active_chats ADD COLUMN IF NOT EXISTS budget_note text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS lukas_chat_request_ids (
  conversation_id integer NOT NULL REFERENCES lukas_conversations(id) ON DELETE CASCADE,
  turn_key text NOT NULL,
  question_id integer NOT NULL REFERENCES lukas_messages(id) ON DELETE CASCADE,
  PRIMARY KEY(conversation_id,turn_key)
);
--> statement-breakpoint
INSERT INTO lukas_chat_request_ids(conversation_id,turn_key,question_id)
  SELECT conversation_id,lower(turn_key),question_id FROM lukas_active_chats
  ON CONFLICT DO NOTHING;
