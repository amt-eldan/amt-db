ALTER TABLE "order_lines" ADD COLUMN IF NOT EXISTS "qty_supplied_source" text;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN IF NOT EXISTS "dismissed_bols" jsonb;