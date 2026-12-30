-- Which answer was already looked at, so that a chat with a new one can be marked.
-- Existing chats keep NULL and are not marked until they are opened again.
ALTER TABLE lukas_conversations ADD COLUMN IF NOT EXISTS seen_message_id integer;
