CREATE TABLE "mail_delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"recipient_hash" text NOT NULL,
	"sender_user_id" text,
	"tenant_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "mail_delivery_kind_check" CHECK (kind in ('verification', 'password_reset', 'invitation')),
	CONSTRAINT "mail_delivery_status_check" CHECK (status in ('pending', 'sent', 'failed')),
	CONSTRAINT "mail_delivery_recipient_hash_check" CHECK ("mail_delivery"."recipient_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "mail_delivery_error_code_check" CHECK ("mail_delivery"."error_code" is null or "mail_delivery"."error_code" ~ '^[A-Za-z0-9_]{1,40}$')
);
--> statement-breakpoint
ALTER TABLE "mail_delivery" ADD CONSTRAINT "mail_delivery_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_delivery_created_idx" ON "mail_delivery" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "mail_delivery_recipient_idx" ON "mail_delivery" USING btree ("recipient_hash","created_at");--> statement-breakpoint
CREATE INDEX "mail_delivery_sender_idx" ON "mail_delivery" USING btree ("sender_user_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_delivery_tenant_idx" ON "mail_delivery" USING btree ("tenant_id","created_at");