-- Veri dışa aktarma (DECISIONS K121–K123). 0000–0021 değiştirilmez. Yeni tablo `app` şemasında (Drizzle şemasının
-- dışında, 0020/0021 gibi elle yazılmış).
--
-- Muhasebeci dışa aktarma izni: varsayılan kapalı (satır yok = izin yok). Yalnız sahip açar/kapatır; yalnız
-- `accountant` rolündeki üyeye verilebilir; API ayrıca rolü her istekte yeniden denetler (rol değişince izin etkisizdir).
-- Üyelik silinince satır kendiliğinden gider (yeniden davet edilen kişi eski izni devralmaz). Satır silinmez:
-- geri alma `allowed = false` ile yapılır; her değişiklik denetim kaydına yazılır (export.permission_changed).
CREATE TABLE app.export_grant (
  tenant_id uuid NOT NULL,
  user_id text NOT NULL,
  allowed boolean NOT NULL DEFAULT false,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT export_grant_membership_fk FOREIGN KEY (tenant_id, user_id)
    REFERENCES public.membership (tenant_id, user_id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE app.export_grant ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.export_grant FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (allowed, updated_by, updated_at) ON app.export_grant TO accrora_app;
--> statement-breakpoint
-- Sahip kiracısının tüm satırlarını, diğer üyeler yalnız kendi satırını görür.
CREATE POLICY export_grant_select ON app.export_grant FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id()
  AND (app.member_role(tenant_id) = 'owner' OR user_id = app.current_user_id()));
--> statement-breakpoint
-- Yazma yalnız sahip, yalnız muhasebeci satırına ve kendi adına.
CREATE POLICY export_grant_insert ON app.export_grant FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) = 'owner'
  AND updated_by = app.current_user_id()
  AND EXISTS (SELECT 1 FROM public.membership m WHERE m.tenant_id = export_grant.tenant_id AND m.user_id = export_grant.user_id AND m.role = 'accountant'));
--> statement-breakpoint
CREATE POLICY export_grant_update ON app.export_grant FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) = 'owner')
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) = 'owner'
  AND updated_by = app.current_user_id()
  AND EXISTS (SELECT 1 FROM public.membership m WHERE m.tenant_id = export_grant.tenant_id AND m.user_id = export_grant.user_id AND m.role = 'accountant'));
