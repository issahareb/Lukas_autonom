-- Free tokens of OpenAI used on one day, counted by the model group they belong to.
-- Only numbers: what was sent is never kept.
CREATE TABLE IF NOT EXISTS lukas_free_tokens (
  day date NOT NULL,
  pot text NOT NULL,
  tokens bigint NOT NULL CHECK (tokens >= 0),
  PRIMARY KEY (day, pot)
);
