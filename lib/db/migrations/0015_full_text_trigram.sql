-- Trigramm-Index fuer die Gedaechtnissuche.
--
-- Die Suche filtert mit ILIKE '%wort%'. Ohne Index liest Postgres dafuer jede
-- Zeile des Chat-Archivs und aller Erinnerungen — bei jeder Nachricht an
-- Lukas. pg_trgm macht genau diese Form indexierbar, ohne eine Zeile der
-- Abfragen zu aendern.
--
-- KANN NICHT SCHEITERN: Darf die Datenbankrolle keine Extension anlegen,
-- bleibt alles wie bisher (langsamer, aber vollstaendig). Ein fehlender Index
-- darf nie den Serverstart verhindern.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'pg_trgm nicht verfuegbar (%), Suche laeuft ohne Index', SQLERRM;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS "lukas_messages_content_trgm_idx" ON "lukas_messages" USING gin ("content" gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS "lukas_memories_content_trgm_idx" ON "lukas_memories" USING gin ("content" gin_trgm_ops);
  END IF;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'Trigramm-Index nicht angelegt (%)', SQLERRM;
END $$;
