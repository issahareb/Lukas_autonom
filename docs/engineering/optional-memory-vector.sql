-- SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
-- SPDX-License-Identifier: AGPL-3.0-only
-- Optional maintenance operation for a disposable copy first. Requires
-- pgvector in public. Adding a stored column rewrites and locks the table.
-- The application never executes this file. See ASSURANCE.md before use.
ALTER TABLE lukas_memories
  ADD COLUMN retrieval_vector public.vector
  GENERATED ALWAYS AS (
    CASE WHEN jsonb_typeof(embedding) = 'array' THEN
      CASE WHEN jsonb_array_length(embedding) BETWEEN 1 AND 16000
        AND NOT (embedding @? '$[*] ? (@.type() != "number")')
        THEN embedding::text::public.vector END
    END
  ) STORED;
