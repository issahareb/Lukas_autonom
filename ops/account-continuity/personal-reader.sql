-- SPDX-License-Identifier: AGPL-3.0-only
-- Manual, one-time installation on Personal only, after backup and owner review.
-- Never loaded by either app. Requires a dedicated restricted login provisioned separately.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='lukas_knowledge_reader'
      AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR rolinherit))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member='lukas_knowledge_reader'::regrole)
    OR EXISTS (SELECT FROM pg_class t JOIN pg_namespace n ON t.relnamespace=n.oid
       WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND t.relkind IN ('r','v','m','p','f')
       AND has_any_column_privilege('lukas_knowledge_reader',t.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
    OR has_schema_privilege('lukas_knowledge_reader','public','CREATE')
    OR has_database_privilege('lukas_knowledge_reader',current_database(),'CREATE')
  THEN RAISE EXCEPTION 'Isolated reader required'; END IF;
END $guard$;
CREATE SCHEMA personal_link;
REVOKE ALL ON SCHEMA personal_link FROM PUBLIC;

-- One active recipient. No implicit entitlement from plan, owner status or contact fields.
CREATE TABLE personal_link.binding (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  source_id uuid UNIQUE NOT NULL, account_id uuid NOT NULL, address text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  CHECK (address=lower(btrim(address)) AND address LIKE '%@%'),
  UNIQUE(source_id,account_id,address)
);
-- Private review area. Never grant the reader access to this view or base tables.
CREATE VIEW personal_link.candidates AS
SELECT kind, origin, body, sha256(convert_to(body,'UTF8')) AS fingerprint
FROM (
  SELECT 'profile' AS kind,id AS origin,
    concat_ws(E'\n',name,firma,branche,website,ort,ueber) AS body
    FROM public.lukas_profil WHERE id=1
  UNION ALL SELECT 'memory',id,content FROM public.lukas_memories
    WHERE gueltig_bis IS NULL AND ersetzt_durch IS NULL
  UNION ALL SELECT 'company',id,concat_ws(E'\n',titel,inhalt) FROM public.lukas_firmenwissen
    WHERE bereich NOT IN ('telefon','telephone')
  UNION ALL SELECT 'claim',id,concat_ws(' ',subject,predicate,value) FROM public.lukas_claims
    WHERE status IN ('verified','corroborated')
  UNION ALL SELECT 'project',id,concat_ws(E'\n',title,description,status,progress) FROM public.lukas_goals
  UNION ALL SELECT 'report',id,concat_ws(E'\n',status,text,erreicht) FROM public.lukas_ziel_berichte
  UNION ALL SELECT 'skill',id,concat_ws(E'\n',name,beschreibung) FROM public.lukas_skills WHERE status='aktiv'
  UNION ALL SELECT 'episode',id,summary FROM public.lukas_episodes
  UNION ALL SELECT 'strategy',id,concat_ws(E'\n',name,rule) FROM public.lukas_strategies WHERE active
  UNION ALL SELECT 'experience',id,concat_ws(E'\n',werkzeug,kontext,gelungen,grund)
    FROM public.lukas_erfahrungen WHERE recall_mode<>'paused'
  UNION ALL SELECT 'message',m.id,concat_ws(E'\n',c.title,m.role,m.content)
    FROM public.lukas_messages m JOIN public.lukas_conversations c ON c.id=m.conversation_id
    WHERE m.role IN ('user','assistant')
  UNION ALL SELECT 'file',id,filename FROM public.lukas_attachments
) AS items WHERE length(btrim(body))>0;

-- Approval is per version AND per link. An edit, retraction, replacement or
-- deletion stops the text being served until explicitly reviewed again.
CREATE TABLE personal_link.review (
  source_id uuid NOT NULL, account_id uuid NOT NULL, address text NOT NULL,
  kind text NOT NULL, origin int NOT NULL, fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  PRIMARY KEY(source_id,account_id,address,kind,origin,fingerprint),
  FOREIGN KEY(source_id,account_id,address) REFERENCES personal_link.binding(source_id,account_id,address)
);
CREATE VIEW personal_link.visible WITH (security_barrier=true) AS
  SELECT b.source_id,b.account_id,b.address,c.kind,c.origin,c.body
  FROM personal_link.binding b JOIN personal_link.review r USING(source_id,account_id,address)
  JOIN personal_link.candidates c USING(kind,origin,fingerprint)
  WHERE b.enabled;
REVOKE ALL ON ALL TABLES IN SCHEMA personal_link FROM PUBLIC;
GRANT USAGE ON SCHEMA personal_link TO lukas_knowledge_reader;
GRANT SELECT ON personal_link.visible TO lukas_knowledge_reader;
COMMIT;
