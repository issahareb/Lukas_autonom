-- Opening a chat and the list of chats look for the messages of one conversation.
-- Without this index both read every message of every chat.
CREATE INDEX IF NOT EXISTS lukas_messages_conversation_idx ON lukas_messages (conversation_id, id);
