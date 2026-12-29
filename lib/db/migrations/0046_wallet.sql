-- Sign-ins, cards and addresses. Values are stored encrypted only.
CREATE TABLE IF NOT EXISTS "lukas_wallet" (
  "id" serial PRIMARY KEY NOT NULL,
  "art" text NOT NULL,
  "titel" text NOT NULL,
  "domain" text,
  "sitzung" text,
  "anzeige" text DEFAULT '' NOT NULL,
  "geheim" text NOT NULL,
  "quelle" text DEFAULT 'betreiber' NOT NULL,
  "zuletzt_benutzt" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "lukas_wallet_art" CHECK ("art" IN ('anmeldung', 'karte', 'adresse')),
  CONSTRAINT "lukas_wallet_anmeldung" CHECK ("art" <> 'anmeldung' OR ("domain" IS NOT NULL AND "sitzung" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lukas_wallet_sitzung_idx" ON "lukas_wallet" USING btree ("sitzung");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_wallet_art_idx" ON "lukas_wallet" USING btree ("art");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_wallet_code" (
  "id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
  "hash" text NOT NULL,
  "fehlversuche" integer DEFAULT 0 NOT NULL,
  "gesperrt_bis" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "lukas_wallet_code_single" CHECK ("id" = 1)
);
