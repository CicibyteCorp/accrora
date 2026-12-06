-- Şirket logosu (DECISIONS K150): dosya ek deposunda, kayıt burada. Kaldırma yumuşaktır (removed_at), kayıt ve dosya kalır;
-- kiracı başına en çok bir görünür logo. 0000–0026 değiştirilmez. Üst kısım drizzle-kit ile üretildi; RLS, yetki ve
-- tetikleyiciler elle eklendi.
CREATE TABLE "organization_logo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" text,
	CONSTRAINT "organization_logo_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "organization_logo_storage_key_check" CHECK ("organization_logo"."storage_key" ~ ('^' || "organization_logo"."tenant_id"::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')),
	CONSTRAINT "organization_logo_content_type_check" CHECK (content_type in ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "organization_logo_size_check" CHECK ("organization_logo"."size_bytes" between 1 and 1048576),
	CONSTRAINT "organization_logo_sha256_check" CHECK ("organization_logo"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "organization_logo" ADD CONSTRAINT "organization_logo_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_logo" ADD CONSTRAINT "organization_logo_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_logo" ADD CONSTRAINT "organization_logo_removed_by_auth_user_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "organization_logo_one_active" ON "organization_logo" USING btree ("tenant_id") WHERE "organization_logo"."removed_at" is null;--> statement-breakpoint

-- ============================================================== yetki işlevi
-- Sahip veya yönetici (API organization.update ile aynı küme), yalnız etkin kiracıda.
CREATE FUNCTION app.org_manager(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_tenant = app.current_tenant_id() AND app.member_role(p_tenant) IN ('owner', 'admin') $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.org_manager(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.org_manager(uuid) TO accrora_app;
--> statement-breakpoint

-- ============================================================== yetkiler ve RLS
-- Silme yetkisi yok; güncelleme yalnız kaldırma sütunlarında.
GRANT SELECT, INSERT ON public.organization_logo TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (removed_at, removed_by) ON public.organization_logo TO accrora_app;
--> statement-breakpoint
ALTER TABLE public.organization_logo ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Okuma: üyelik yeterli (kiracı bağlamı olmadan da: organizasyon listesi her kartın logosunu gösterir); üye olmayan görmez.
CREATE POLICY organization_logo_select ON public.organization_logo FOR SELECT TO accrora_app USING (app.member_role(tenant_id) IS NOT NULL);
--> statement-breakpoint
CREATE POLICY organization_logo_insert ON public.organization_logo FOR INSERT TO accrora_app WITH CHECK (app.org_manager(tenant_id));
--> statement-breakpoint
CREATE POLICY organization_logo_update ON public.organization_logo FOR UPDATE TO accrora_app
USING (app.org_manager(tenant_id)) WITH CHECK (app.org_manager(tenant_id));
--> statement-breakpoint

-- ============================================================== değişmezlik (tablo sahibine karşı da)
-- Kaldırma tek yönlüdür ve başka hiçbir sütun değişmez; satır silinmez (dosya silme kurucu kararı).
CREATE FUNCTION app.organization_logo_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'organization_logo_append_only' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.storage_key, NEW.content_type, NEW.size_bytes, NEW.sha256, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.storage_key, OLD.content_type, OLD.size_bytes, OLD.sha256, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'organization_logo_immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.organization_logo_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER organization_logo_guard BEFORE UPDATE OR DELETE ON public.organization_logo
FOR EACH ROW EXECUTE FUNCTION app.organization_logo_guard();
--> statement-breakpoint
CREATE TRIGGER organization_logo_no_truncate BEFORE TRUNCATE ON public.organization_logo
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
