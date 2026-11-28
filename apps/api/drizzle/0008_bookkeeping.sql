CREATE TABLE "attachment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"display_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachment_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "attachment_storage_key_check" CHECK ("attachment"."storage_key" ~ ('^' || "attachment"."tenant_id"::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')),
	CONSTRAINT "attachment_content_type_check" CHECK (content_type in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "attachment_size_check" CHECK ("attachment"."size_bytes" between 1 and 10485760),
	CONSTRAINT "attachment_sha256_check" CHECK ("attachment"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "attachment_name_check" CHECK (length("attachment"."display_name") between 1 and 200 and "attachment"."display_name" !~ '[/\\[:cntrl:]]')
);
--> statement-breakpoint
CREATE TABLE "contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"tax_id" text,
	"notes" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "contact_kind_check" CHECK ("contact"."kind" in ('customer', 'vendor', 'both')),
	CONSTRAINT "contact_status_check" CHECK ("contact"."status" in ('active', 'archived')),
	CONSTRAINT "contact_name_check" CHECK (length(btrim("contact"."name")) between 1 and 200),
	CONSTRAINT "contact_email_check" CHECK ("contact"."email" is null or (length("contact"."email") <= 320 and position('@' in "contact"."email") > 1)),
	CONSTRAINT "contact_tax_id_check" CHECK ("contact"."tax_id" is null or length("contact"."tax_id") <= 50),
	CONSTRAINT "contact_notes_check" CHECK ("contact"."notes" is null or length("contact"."notes") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "ledger_document" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"doc_date" date NOT NULL,
	"contact_id" uuid,
	"description" text DEFAULT '' NOT NULL,
	"reference" text,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"category_account_id" uuid NOT NULL,
	"payment_account_id" uuid NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_document_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "ledger_document_kind_check" CHECK ("ledger_document"."kind" in ('expense', 'income')),
	CONSTRAINT "ledger_document_amount_check" CHECK ("ledger_document"."amount_minor" > 0),
	CONSTRAINT "ledger_document_date_range_check" CHECK ("ledger_document"."doc_date" between '1900-01-01' and '2200-12-31'),
	CONSTRAINT "ledger_document_description_check" CHECK (length("ledger_document"."description") <= 500),
	CONSTRAINT "ledger_document_reference_check" CHECK ("ledger_document"."reference" is null or length("ledger_document"."reference") between 1 and 100),
	CONSTRAINT "ledger_document_idempotency_check" CHECK ("ledger_document"."idempotency_key" is null or length("ledger_document"."idempotency_key") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "ledger_settings" ADD COLUMN "fiscal_year_start_month" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "public"."ledger_document"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_currency_currency_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currency"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_entry_fk" FOREIGN KEY ("tenant_id","journal_entry_id") REFERENCES "public"."journal_entry"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_category_fk" FOREIGN KEY ("tenant_id","category_account_id") REFERENCES "public"."account"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_payment_fk" FOREIGN KEY ("tenant_id","payment_account_id") REFERENCES "public"."account"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."contact"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_document" ADD CONSTRAINT "ledger_document_org_currency_fk" FOREIGN KEY ("tenant_id","currency") REFERENCES "public"."organization"("id","base_currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_document_idx" ON "attachment" USING btree ("tenant_id","document_id");--> statement-breakpoint
CREATE INDEX "contact_tenant_name_idx" ON "contact" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_document_entry_uq" ON "ledger_document" USING btree ("journal_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_document_idempotency_uq" ON "ledger_document" USING btree ("tenant_id","idempotency_key") WHERE "ledger_document"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "ledger_document_tenant_date_idx" ON "ledger_document" USING btree ("tenant_id","doc_date");--> statement-breakpoint
CREATE INDEX "ledger_document_duplicate_idx" ON "ledger_document" USING btree ("tenant_id","kind","amount_minor");--> statement-breakpoint
ALTER TABLE "ledger_settings" ADD CONSTRAINT "ledger_settings_fiscal_month_check" CHECK ("ledger_settings"."fiscal_year_start_month" between 1 and 12);