-- Kiracı yalıtımı: satır düzeyi güvenlik (RLS), yetkiler ve güvenlik fonksiyonları.
--
-- Roller (src/db/bootstrap.ts kurar):
--   accrora_owner  tabloların sahibi; yalnız migrasyonlar bu rolle çalışır.
--   accrora_app    uygulamanın bağlandığı rol; süper kullanıcı değil, BYPASSRLS yok,
--                  hiçbir tablonun sahibi değil. Bu yüzden aşağıdaki politikalar ona her zaman uygulanır.
--
-- Bağlam: sunucu her işlemde `set_config('app.user_id', ..., true)` ve kiracı gerekiyorsa
-- `set_config('app.tenant_id', ..., true)` ayarlar. Sunucu üyeliği ayrıca doğrular; RLS ikinci engeldir.
-- Bağlam yoksa politikalar hiçbir kiracı satırı göstermez.

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO accrora_app;
--> statement-breakpoint
CREATE SCHEMA app;
--> statement-breakpoint
REVOKE ALL ON SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO accrora_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
--> statement-breakpoint

-- ---------------------------------------------------------------- bağlam
CREATE FUNCTION app.current_user_id() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;
--> statement-breakpoint
CREATE FUNCTION app.current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

-- Geçerli kullanıcının verilen kiracıdaki rolü (üye değilse NULL).
-- SECURITY DEFINER: membership'in kendi politikası bu fonksiyonu kullandığı için özyinelemeyi önler.
CREATE FUNCTION app.member_role(p_tenant uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT m.role FROM public.membership m
   WHERE m.tenant_id = p_tenant AND m.user_id = app.current_user_id()
$$;
--> statement-breakpoint

-- ---------------------------------------------------------------- organizasyon kurma
-- Kullanıcı henüz üye olmadığından doğrudan INSERT politikası yoktur; bu fonksiyon
-- faturalama hesabı + organizasyon + sahip üyeliğini tek işlemde oluşturur.
CREATE FUNCTION app.create_organization(
  p_display_name text, p_legal_name text, p_base_currency text, p_locale text, p_timezone text
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
  v_billing uuid;
  v_org uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auth_user u WHERE u.id = v_user AND u.email_verified) THEN
    RAISE EXCEPTION 'email_not_verified' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = p_timezone) THEN
    RAISE EXCEPTION 'invalid_timezone' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.billing_account (name, owner_user_id)
  VALUES (p_display_name, v_user)
  RETURNING id INTO v_billing;

  INSERT INTO public.organization
    (billing_account_id, display_name, legal_name, base_currency, locale, timezone, created_by)
  VALUES (v_billing, p_display_name, p_legal_name, p_base_currency, p_locale, p_timezone, v_user)
  RETURNING id INTO v_org;

  INSERT INTO public.membership (tenant_id, user_id, role) VALUES (v_org, v_user, 'owner');
  RETURN v_org;
END
$$;
--> statement-breakpoint

-- ---------------------------------------------------------------- davet kabulü
-- Davet edilen kişi kiracının üyesi olmadığından daveti RLS ile göremez. Fonksiyon yalnız
-- belirteç özeti eşleşen, süresi geçmemiş, iptal edilmemiş, kullanılmamış ve doğrulanmış
-- e-posta adresine yazılmış daveti kabul eder. Başarısızlık nedenleri dışarıya ayrıştırılmaz.
CREATE FUNCTION app.accept_invitation(p_token_hash text)
RETURNS TABLE (tenant_id uuid, role text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_user text := app.current_user_id();
  v_email text;
  v_inv public.invitation%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  SELECT lower(u.email) INTO v_email FROM public.auth_user u WHERE u.id = v_user AND u.email_verified;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'email_not_verified' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_inv FROM public.invitation i WHERE i.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND
     OR v_inv.accepted_at IS NOT NULL
     OR v_inv.revoked_at IS NOT NULL
     OR v_inv.expires_at <= now()
     OR v_inv.email <> v_email THEN
    RAISE EXCEPTION 'invitation_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.membership m WHERE m.tenant_id = v_inv.tenant_id AND m.user_id = v_user) THEN
    RAISE EXCEPTION 'already_member' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.membership (tenant_id, user_id, role) VALUES (v_inv.tenant_id, v_user, v_inv.role);
  UPDATE public.invitation i SET accepted_at = now(), accepted_by = v_user WHERE i.id = v_inv.id;
  RETURN QUERY SELECT v_inv.tenant_id, v_inv.role;
END
$$;
--> statement-breakpoint

-- ---------------------------------------------------------------- son sahip korunur
CREATE FUNCTION app.ensure_owner_remains() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.role = 'owner' AND NOT EXISTS (
    SELECT 1 FROM public.membership m WHERE m.tenant_id = OLD.tenant_id AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'last_owner' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER membership_owner_remains
AFTER UPDATE OF role OR DELETE ON public.membership
FOR EACH ROW EXECUTE FUNCTION app.ensure_owner_remains();
--> statement-breakpoint

-- ---------------------------------------------------------------- denetim kaydı yalnız eklenir
CREATE FUNCTION app.audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_is_append_only' USING ERRCODE = 'P0001';
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update_delete
BEFORE UPDATE OR DELETE ON public.audit_log
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate
BEFORE TRUNCATE ON public.audit_log
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------- fonksiyon yetkileri
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  app.current_user_id(), app.current_tenant_id(), app.member_role(uuid),
  app.create_organization(text, text, text, text, text), app.accept_invitation(text)
TO accrora_app;
--> statement-breakpoint

-- ---------------------------------------------------------------- tablo yetkileri
-- Kimlik tabloları (Better Auth) kiracı verisi değildir; uygulama bunları yönetir.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.auth_user, public.auth_session, public.auth_account,
  public.auth_verification, public.auth_two_factor, public.auth_rate_limit
TO accrora_app;
--> statement-breakpoint
GRANT SELECT ON public.billing_account TO accrora_app;
--> statement-breakpoint
GRANT SELECT, UPDATE (display_name, legal_name, locale, timezone, updated_at) ON public.organization TO accrora_app;
--> statement-breakpoint
GRANT SELECT, UPDATE (role, updated_at), DELETE ON public.membership TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (revoked_at) ON public.invitation TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.audit_log TO accrora_app;
--> statement-breakpoint

-- ---------------------------------------------------------------- RLS
ALTER TABLE public.billing_account ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.organization ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.membership ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.invitation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY billing_account_select ON public.billing_account FOR SELECT TO accrora_app
USING (owner_user_id = app.current_user_id());
--> statement-breakpoint

CREATE POLICY organization_select ON public.organization FOR SELECT TO accrora_app
USING (app.member_role(id) IS NOT NULL);
--> statement-breakpoint
CREATE POLICY organization_update ON public.organization FOR UPDATE TO accrora_app
USING (id = app.current_tenant_id() AND app.member_role(id) IN ('owner', 'admin'))
WITH CHECK (id = app.current_tenant_id() AND app.member_role(id) IN ('owner', 'admin'));
--> statement-breakpoint

CREATE POLICY membership_select ON public.membership FOR SELECT TO accrora_app
USING (
  (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IS NOT NULL)
  OR user_id = app.current_user_id()
);
--> statement-breakpoint
-- Yönetici rol değiştirebilir; sahip satırına dokunmak ve sahip atamak yalnız sahibe açıktır.
CREATE POLICY membership_update ON public.membership FOR UPDATE TO accrora_app
USING (
  tenant_id = app.current_tenant_id()
  AND app.member_role(tenant_id) IN ('owner', 'admin')
  AND (role <> 'owner' OR app.member_role(tenant_id) = 'owner')
)
WITH CHECK (
  tenant_id = app.current_tenant_id()
  AND app.member_role(tenant_id) IN ('owner', 'admin')
  AND (role <> 'owner' OR app.member_role(tenant_id) = 'owner')
);
--> statement-breakpoint
CREATE POLICY membership_delete ON public.membership FOR DELETE TO accrora_app
USING (
  tenant_id = app.current_tenant_id()
  AND app.member_role(tenant_id) IN ('owner', 'admin')
  AND (role <> 'owner' OR app.member_role(tenant_id) = 'owner')
);
--> statement-breakpoint

CREATE POLICY invitation_select ON public.invitation FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY invitation_insert ON public.invitation FOR INSERT TO accrora_app
WITH CHECK (
  tenant_id = app.current_tenant_id()
  AND app.member_role(tenant_id) IN ('owner', 'admin')
  AND invited_by = app.current_user_id()
);
--> statement-breakpoint
CREATE POLICY invitation_update ON public.invitation FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint

CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
-- Kiracısız kayıtlar (giriş, kayıt) kimlik olaylarıdır; kiracı kayıtları yalnız üye tarafından
-- ve yalnız kendi adına yazılabilir.
CREATE POLICY audit_log_insert ON public.audit_log FOR INSERT TO accrora_app
WITH CHECK (
  (tenant_id IS NULL
    AND (app.current_user_id() IS NULL OR actor_user_id IS NOT DISTINCT FROM app.current_user_id()))
  OR (tenant_id = app.current_tenant_id()
    AND app.member_role(tenant_id) IS NOT NULL
    AND actor_user_id IS NOT DISTINCT FROM app.current_user_id())
);
