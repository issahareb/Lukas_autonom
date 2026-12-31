-- Phones that want to hear at once when something waits. The ticket rings one phone through the service that
-- holds Apple's key; the address of the phone itself is not known here.
CREATE TABLE IF NOT EXISTS "lukas_push_devices" (
  "ticket" text PRIMARY KEY NOT NULL,
  "approval_id" integer DEFAULT 0 NOT NULL,
  "notice_id" integer DEFAULT 0 NOT NULL,
  "follow_id" integer,
  "follow_after" integer DEFAULT 0 NOT NULL,
  "follow_since" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
