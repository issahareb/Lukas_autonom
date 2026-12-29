-- Forward-only audit of Personal approvals and outbound action reservations.
-- No copies of previews, recipients, tool input, results or provider secrets.
CREATE TABLE IF NOT EXISTS "lukas_security_events" (
  "position" bigint PRIMARY KEY,
  "event" text NOT NULL,
  "digest" text NOT NULL
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lukas_append_security_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  prior text;
  seq bigint;
  payload text;
  before_hash text;
  after_hash text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    before_hash := encode(sha256(convert_to(to_jsonb(OLD)::text,'UTF8')), 'hex');
  END IF;
  IF TG_OP <> 'DELETE' THEN
    after_hash := encode(sha256(convert_to(to_jsonb(NEW)::text,'UTF8')), 'hex');
  END IF;
  IF before_hash = after_hash THEN RETURN NULL; END IF;
  payload := jsonb_build_array(1, TG_TABLE_NAME, TG_OP, COALESCE(NEW.id, OLD.id),
    clock_timestamp(), before_hash, after_hash)::text;
  -- Serialize only the final append, after the application has done its work.
  -- No gaps on abort. A failed append rolls back the state change as well.
  PERFORM pg_advisory_xact_lock(hashtextextended('lukas:security-events:v1',0));
  SELECT position, digest INTO seq, prior FROM public.lukas_security_events
    ORDER BY position DESC LIMIT 1;
  seq := coalesce(seq,0) + 1;
  INSERT INTO public.lukas_security_events(position, event, digest)
    VALUES (seq, payload, encode(sha256(convert_to(
      'lukas:v1:' || seq::text || ':' || coalesce(prior,repeat('0',64)) || ':' || payload,
      'UTF8')), 'hex'));
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER lukas_approval_event
AFTER INSERT OR UPDATE OR DELETE ON public.lukas_approvals
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.lukas_append_security_event();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER lukas_action_event
AFTER INSERT OR UPDATE OR DELETE ON public.lukas_aktionen
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.lukas_append_security_event();
