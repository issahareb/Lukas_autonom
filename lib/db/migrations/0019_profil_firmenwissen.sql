-- Betreiberprofil und Firmenwissen (Einrichtungsassistent). Idempotent wie 0017.
CREATE TABLE IF NOT EXISTS "lukas_firmenwissen" (
	"id" serial PRIMARY KEY NOT NULL,
	"titel" text NOT NULL,
	"inhalt" text NOT NULL,
	"bereich" text DEFAULT 'sonstiges' NOT NULL,
	"oeffentlich" boolean DEFAULT true NOT NULL,
	"quelle" text DEFAULT 'text' NOT NULL,
	"quelle_detail" text,
	"reihenfolge" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lukas_profil" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"name" text,
	"art" text,
	"firma" text,
	"branche" text,
	"website" text,
	"ort" text,
	"kontakt_email" text,
	"telefon_oeffentlich" text,
	"ueber" text,
	"eingerichtet_am" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lukas_firmenwissen_bereich_idx" ON "lukas_firmenwissen" USING btree ("bereich","reihenfolge");