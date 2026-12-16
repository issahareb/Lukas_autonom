-- Zielbilanz: Arbeitsgaenge je Ziel. Idempotent wie 0017/0019.
CREATE TABLE IF NOT EXISTS "lukas_ziel_arbeit" (
	"id" serial PRIMARY KEY NOT NULL,
	"goal_id" integer NOT NULL,
	"root_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lukas_ziel_arbeit_ziel_root_idx" ON "lukas_ziel_arbeit" USING btree ("goal_id","root_id");
