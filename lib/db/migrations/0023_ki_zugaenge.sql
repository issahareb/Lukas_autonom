-- KI-Zugaenge aus Dashboard/Assistent (Schluessel nur verschluesselt). Idempotent wie 0019-0022.
CREATE TABLE IF NOT EXISTS "lukas_ki_zugaenge" (
	"id" text PRIMARY KEY NOT NULL,
	"art" text NOT NULL,
	"geheim" text,
	"basis_url" text,
	"bezeichnung" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
