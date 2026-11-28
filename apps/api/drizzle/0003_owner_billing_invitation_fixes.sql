-- M1 inceleme düzeltmeleri. 0001_rls.sql değiştirilmez; buradaki tanımlar onun üzerine yazar.
--
-- 1) Son sahip koruması eşzamanlı işlemlerde aşılıyordu: iki sahip aynı anda birbirini düşürünce
--    tetikleyici diğer işlemin kesinleşmemiş değişikliğini görmüyordu. Artık sayımdan önce kiracıya
--    özel işlem kilidi alınır; ikinci işlem ilki bitene kadar bekler ve sayımı yeni anlık görüntüyle yapar.
CREATE OR REPLACE FUNCTION app.ensure_owner_remains() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.role = 'owner' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('accrora.tenant_owners:' || OLD.tenant_id::text, 0));
    IF NOT EXISTS (
      SELECT 1 FROM public.membership m WHERE m.tenant_id = OLD.tenant_id AND m.role = 'owner'
    ) THEN
      RAISE EXCEPTION 'last_owner' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint

-- 2) K7: kullanıcının faturalama hesabı varsa yeni organizasyon onu kullanır. Aynı kullanıcının
--    eşzamanlı ilk kurulumları kullanıcıya özel işlem kilidiyle sıraya girer (çift hesap oluşmaz).
CREATE OR REPLACE FUNCTION app.create_organization(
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

  PERFORM pg_advisory_xact_lock(hashtextextended('accrora.billing_owner:' || v_user, 0));
  SELECT b.id INTO v_billing FROM public.billing_account b
   WHERE b.owner_user_id = v_user ORDER BY b.created_at, b.id LIMIT 1;
  IF v_billing IS NULL THEN
    INSERT INTO public.billing_account (name, owner_user_id)
    VALUES (p_display_name, v_user)
    RETURNING id INTO v_billing;
  END IF;

  INSERT INTO public.organization
    (billing_account_id, display_name, legal_name, base_currency, locale, timezone, created_by)
  VALUES (v_billing, p_display_name, p_legal_name, p_base_currency, p_locale, p_timezone, v_user)
  RETURNING id INTO v_org;

  INSERT INTO public.membership (tenant_id, user_id, role) VALUES (v_org, v_user, 'owner');
  RETURN v_org;
END
$$;
--> statement-breakpoint

-- 3) Kiracı bağlamındayken kullanıcının başka kiracılardaki kendi üyelik satırları da görünüyordu.
--    Kendi satırları artık yalnız kiracı bağlamı yokken (organizasyon listesi) görünür.
DROP POLICY membership_select ON public.membership;
--> statement-breakpoint
CREATE POLICY membership_select ON public.membership FOR SELECT TO accrora_app
USING (
  (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IS NOT NULL)
  OR (app.current_tenant_id() IS NULL AND user_id = app.current_user_id())
);
