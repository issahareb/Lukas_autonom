-- The monthly allowance for models on the own machine. They cost no money, so it counts tokens.
ALTER TABLE lukas_work_budget ADD COLUMN IF NOT EXISTS monthly_tokens bigint;--> statement-breakpoint
ALTER TABLE lukas_work_charges ADD COLUMN IF NOT EXISTS held_tokens bigint;--> statement-breakpoint
ALTER TABLE lukas_work_charges ADD COLUMN IF NOT EXISTS charged_tokens bigint;
