-- Defter tabloları (drizzle-kit ile üretildi). Tek elle değişiklik: organizasyondaki (id, base_currency)
-- benzersiz kısıtı, ona bağlanan yabancı anahtardan önce oluşturulsun diye en başa alındı.
ALTER TABLE "organization" ADD CONSTRAINT "organization_id_currency_uq" UNIQUE("id","base_currency");
--> statement-breakpoint
CREATE TABLE "account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"subtype" text NOT NULL,
	"is_contra" boolean DEFAULT false NOT NULL,
	"normal_balance" text GENERATED ALWAYS AS (case when (type in ('asset', 'expense')) <> is_contra then 'debit' else 'credit' end) STORED NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"description" text,
	"template_key" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "account_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "account_type_check" CHECK (type in ('asset', 'liability', 'equity', 'income', 'expense')),
	CONSTRAINT "account_subtype_check" CHECK ((type = 'asset' and subtype in ('cash_bank', 'receivable', 'prepayment', 'fixed_asset', 'other_asset')) or (type = 'liability' and subtype in ('payable', 'credit_card', 'accrued', 'tax_payable', 'loan', 'other_liability')) or (type = 'equity' and subtype in ('share_capital', 'paid_in_capital', 'retained_earnings', 'current_earnings', 'owner_equity', 'opening_balance')) or (type = 'income' and subtype in ('sales', 'subscription', 'other_income', 'contra_revenue')) or (type = 'expense' and subtype in ('cost_of_sales', 'software', 'hosting', 'ai_services', 'infrastructure', 'marketing', 'professional', 'bank_fees', 'admin', 'research', 'equipment', 'other_expense'))),
	CONSTRAINT "account_status_check" CHECK ("account"."status" in ('active', 'archived')),
	CONSTRAINT "account_code_check" CHECK ("account"."code" ~ '^[0-9A-Za-z.-]{1,20}$'),
	CONSTRAINT "account_name_check" CHECK (length(btrim("account"."name")) between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "currency" (
	"code" text PRIMARY KEY NOT NULL,
	"minor_units" smallint NOT NULL,
	CONSTRAINT "currency_minor_units_check" CHECK ("currency"."minor_units" between 0 and 4)
);
--> statement-breakpoint
CREATE TABLE "journal_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entry_number" bigint,
	"entry_type" text DEFAULT 'standard' NOT NULL,
	"entry_date" date NOT NULL,
	"currency" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source_type" text,
	"source_id" text,
	"reversal_of" uuid,
	"idempotency_key" text,
	"request_hash" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_by" text,
	"submitted_at" timestamp with time zone,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"posted_by" text,
	"posted_at" timestamp with time zone,
	CONSTRAINT "journal_entry_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "journal_entry_tenant_id_currency_uq" UNIQUE("tenant_id","id","currency"),
	CONSTRAINT "journal_entry_type_check" CHECK ("journal_entry"."entry_type" in ('standard', 'opening', 'reversal')),
	CONSTRAINT "journal_entry_status_check" CHECK ("journal_entry"."status" in ('draft', 'pending_approval', 'approved', 'posted')),
	CONSTRAINT "journal_entry_reversal_check" CHECK (("journal_entry"."entry_type" = 'reversal') = ("journal_entry"."reversal_of" is not null)),
	CONSTRAINT "journal_entry_source_check" CHECK (("journal_entry"."source_type" is null and "journal_entry"."source_id" is null) or (length("journal_entry"."source_type") between 1 and 50 and length("journal_entry"."source_id") between 1 and 200)),
	CONSTRAINT "journal_entry_idempotency_check" CHECK ("journal_entry"."idempotency_key" is null or length("journal_entry"."idempotency_key") between 1 and 200),
	CONSTRAINT "journal_entry_description_check" CHECK (length("journal_entry"."description") <= 500)
);
--> statement-breakpoint
CREATE TABLE "journal_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"description" text,
	CONSTRAINT "journal_line_amount_check" CHECK ("journal_line"."amount_minor" <> 0),
	CONSTRAINT "journal_line_no_check" CHECK ("journal_line"."line_no" between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "ledger_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"require_approval" boolean DEFAULT false NOT NULL,
	"locked_through" date,
	"lock_change_reason" text,
	"next_entry_number" bigint DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_currency_currency_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currency"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_submitted_by_auth_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_approved_by_auth_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_posted_by_auth_user_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_org_currency_fk" FOREIGN KEY ("tenant_id","currency") REFERENCES "public"."organization"("id","base_currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_reversal_fk" FOREIGN KEY ("tenant_id","reversal_of") REFERENCES "public"."journal_entry"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_currency_currency_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currency"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_entry_fk" FOREIGN KEY ("tenant_id","entry_id","currency") REFERENCES "public"."journal_entry"("tenant_id","id","currency") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "public"."account"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_settings" ADD CONSTRAINT "ledger_settings_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_tenant_code_uq" ON "account" USING btree ("tenant_id",lower("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_idempotency_uq" ON "journal_entry" USING btree ("tenant_id","idempotency_key") WHERE "journal_entry"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_reversal_uq" ON "journal_entry" USING btree ("tenant_id","reversal_of") WHERE "journal_entry"."reversal_of" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_number_uq" ON "journal_entry" USING btree ("tenant_id","entry_number") WHERE "journal_entry"."entry_number" is not null;--> statement-breakpoint
CREATE INDEX "journal_entry_tenant_date_idx" ON "journal_entry" USING btree ("tenant_id","entry_date");--> statement-breakpoint
CREATE INDEX "journal_entry_tenant_status_idx" ON "journal_entry" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_line_entry_no_uq" ON "journal_line" USING btree ("entry_id","line_no");--> statement-breakpoint
CREATE INDEX "journal_line_tenant_account_idx" ON "journal_line" USING btree ("tenant_id","account_id");
