-- Additive only: a preview build sharing the database may run this while the
-- previous deployment is still serving.
CREATE TABLE IF NOT EXISTS "purchase_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"identity" text NOT NULL,
	"doc_type" text NOT NULL,
	"doc_number" text,
	"doc_date" date NOT NULL,
	"supplier" text,
	"currency" text NOT NULL,
	"items" jsonb NOT NULL,
	"charges" jsonb NOT NULL,
	"total_before_vat" numeric,
	"fx_rate" numeric,
	"fx_rate_date" date,
	"email_id" text NOT NULL,
	"thread_id" text,
	"subject" text,
	"sender" text,
	"received_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_documents_identity_unique" UNIQUE("identity")
);
--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN IF NOT EXISTS "buy_foreign_source" text;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN IF NOT EXISTS "price_doc_type" text;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN IF NOT EXISTS "price_doc_date" date;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN IF NOT EXISTS "shipping_cost_source" text;
