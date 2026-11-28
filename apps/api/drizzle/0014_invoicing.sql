CREATE TABLE "document_void" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid,
	"payment_id" uuid,
	"reversal_entry_id" uuid NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_void_target_check" CHECK (num_nonnulls("document_void"."invoice_id", "document_void"."payment_id") = 1),
	CONSTRAINT "document_void_reason_check" CHECK (length("document_void"."reason") <= 500)
);
--> statement-breakpoint
CREATE TABLE "invoice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"contact_id" uuid NOT NULL,
	"issue_date" date NOT NULL,
	"due_date" date,
	"number" bigint,
	"supplier_reference" text,
	"terms" text,
	"notes" text DEFAULT '' NOT NULL,
	"original_invoice_id" uuid,
	"control_account_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_kind_check" CHECK ("invoice"."kind" in ('sales', 'credit_note', 'bill')),
	CONSTRAINT "invoice_total_check" CHECK ("invoice"."total_minor" > 0),
	CONSTRAINT "invoice_date_range_check" CHECK ("invoice"."issue_date" between '1900-01-01' and '2200-12-31' and ("invoice"."due_date" is null or "invoice"."due_date" between '1900-01-01' and '2200-12-31')),
	CONSTRAINT "invoice_due_check" CHECK (("invoice"."kind" = 'credit_note' and "invoice"."due_date" is null) or ("invoice"."kind" <> 'credit_note' and "invoice"."due_date" is not null and "invoice"."due_date" >= "invoice"."issue_date")),
	CONSTRAINT "invoice_number_check" CHECK ("invoice"."number" is null or ("invoice"."kind" <> 'bill' and "invoice"."number" > 0)),
	CONSTRAINT "invoice_original_check" CHECK (("invoice"."kind" = 'credit_note') = ("invoice"."original_invoice_id" is not null)),
	CONSTRAINT "invoice_supplier_reference_check" CHECK (("invoice"."kind" = 'bill' and "invoice"."supplier_reference" is not null and length("invoice"."supplier_reference") between 1 and 100) or ("invoice"."kind" <> 'bill' and "invoice"."supplier_reference" is null)),
	CONSTRAINT "invoice_terms_check" CHECK ("invoice"."terms" is null or length("invoice"."terms") between 1 and 200),
	CONSTRAINT "invoice_notes_check" CHECK (length("invoice"."notes") <= 2000),
	CONSTRAINT "invoice_idempotency_check" CHECK ("invoice"."idempotency_key" is null or length("invoice"."idempotency_key") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "invoice_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"account_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"amount_minor" bigint NOT NULL,
	"is_tax" boolean DEFAULT false NOT NULL,
	CONSTRAINT "invoice_line_no_check" CHECK (line_no between 1 and 200),
	CONSTRAINT "invoice_line_quantity_check" CHECK ("invoice_line"."quantity" between 1 and 1000000),
	CONSTRAINT "invoice_line_price_check" CHECK ("invoice_line"."unit_price_minor" > 0),
	CONSTRAINT "invoice_line_amount_check" CHECK ("invoice_line"."amount_minor" = "invoice_line"."quantity"::bigint * "invoice_line"."unit_price_minor"),
	CONSTRAINT "invoice_line_tax_quantity_check" CHECK (not "invoice_line"."is_tax" or "invoice_line"."quantity" = 1),
	CONSTRAINT "invoice_line_description_check" CHECK (length("invoice_line"."description") <= 500)
);
--> statement-breakpoint
CREATE TABLE "invoice_profile" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"legal_name" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"tax_id" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"footer" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_profile_legal_name_check" CHECK (length("invoice_profile"."legal_name") <= 300),
	CONSTRAINT "invoice_profile_address_check" CHECK (length("invoice_profile"."address") <= 500),
	CONSTRAINT "invoice_profile_tax_id_check" CHECK (length("invoice_profile"."tax_id") <= 50),
	CONSTRAINT "invoice_profile_email_check" CHECK (length("invoice_profile"."email") <= 320),
	CONSTRAINT "invoice_profile_phone_check" CHECK (length("invoice_profile"."phone") <= 50),
	CONSTRAINT "invoice_profile_footer_check" CHECK (length("invoice_profile"."footer") <= 500)
);
--> statement-breakpoint
CREATE TABLE "payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"pay_date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"cash_account_id" uuid NOT NULL,
	"reference" text,
	"description" text DEFAULT '' NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "payment_kind_check" CHECK ("payment"."kind" in ('receipt', 'payment')),
	CONSTRAINT "payment_amount_check" CHECK ("payment"."amount_minor" > 0),
	CONSTRAINT "payment_date_range_check" CHECK ("payment"."pay_date" between '1900-01-01' and '2200-12-31'),
	CONSTRAINT "payment_reference_check" CHECK ("payment"."reference" is null or length("payment"."reference") between 1 and 100),
	CONSTRAINT "payment_description_check" CHECK (length("payment"."description") <= 500),
	CONSTRAINT "payment_idempotency_check" CHECK ("payment"."idempotency_key" is null or length("payment"."idempotency_key") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "attachment" ALTER COLUMN "document_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "ledger_settings" ADD COLUMN "next_invoice_number" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_settings" ADD COLUMN "next_credit_note_number" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "document_void" ADD CONSTRAINT "document_void_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_void" ADD CONSTRAINT "document_void_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_void" ADD CONSTRAINT "document_void_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_void" ADD CONSTRAINT "document_void_payment_fk" FOREIGN KEY ("tenant_id","payment_id") REFERENCES "public"."payment"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_void" ADD CONSTRAINT "document_void_entry_fk" FOREIGN KEY ("tenant_id","reversal_entry_id") REFERENCES "public"."journal_entry"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_currency_currency_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currency"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_entry_fk" FOREIGN KEY ("tenant_id","journal_entry_id") REFERENCES "public"."journal_entry"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."contact"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_control_fk" FOREIGN KEY ("tenant_id","control_account_id") REFERENCES "public"."account"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_original_fk" FOREIGN KEY ("tenant_id","original_invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_org_currency_fk" FOREIGN KEY ("tenant_id","currency") REFERENCES "public"."organization"("id","base_currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "public"."account"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_profile" ADD CONSTRAINT "invoice_profile_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_currency_currency_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currency"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_entry_fk" FOREIGN KEY ("tenant_id","journal_entry_id") REFERENCES "public"."journal_entry"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_cash_fk" FOREIGN KEY ("tenant_id","cash_account_id") REFERENCES "public"."account"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_org_currency_fk" FOREIGN KEY ("tenant_id","currency") REFERENCES "public"."organization"("id","base_currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_void_entry_uq" ON "document_void" USING btree ("reversal_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_void_invoice_uq" ON "document_void" USING btree ("tenant_id","invoice_id") WHERE "document_void"."invoice_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_void_payment_uq" ON "document_void" USING btree ("tenant_id","payment_id") WHERE "document_void"."payment_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_entry_uq" ON "invoice" USING btree ("journal_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_number_uq" ON "invoice" USING btree ("tenant_id","kind","number") WHERE "invoice"."number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_idempotency_uq" ON "invoice" USING btree ("tenant_id","idempotency_key") WHERE "invoice"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "invoice_tenant_date_idx" ON "invoice" USING btree ("tenant_id","issue_date");--> statement-breakpoint
CREATE INDEX "invoice_contact_idx" ON "invoice" USING btree ("tenant_id","contact_id");--> statement-breakpoint
CREATE INDEX "invoice_original_idx" ON "invoice" USING btree ("tenant_id","original_invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_line_no_uq" ON "invoice_line" USING btree ("tenant_id","invoice_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_entry_uq" ON "payment" USING btree ("journal_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_idempotency_uq" ON "payment" USING btree ("tenant_id","idempotency_key") WHERE "payment"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "payment_invoice_idx" ON "payment" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoice"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_invoice_idx" ON "attachment" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_owner_check" CHECK (num_nonnulls("attachment"."document_id", "attachment"."invoice_id") = 1);