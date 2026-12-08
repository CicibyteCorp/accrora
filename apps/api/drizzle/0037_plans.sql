-- M6 planlar ve haklar, deneme süresi (DECISIONS K210–K215). 0000–0036 değiştirilmez.
--  * Plan adları, fiyatlar, haklar ve deneme süresi veritabanında DEĞİL, yapılandırmadadır (@accrora/core plans.ts).
--    Burada yalnız organizasyonun plan kimliği ve abonelik durumu durur (Stripe'a hazırlık; Stripe sütunu/kodu yok).
--  * `organization.status` (kiracı yaşam döngüsü, 0000) ayrı bir kavramdır ve değişmez.
--  * Bu migrasyondan önce açılmış her organizasyon `legacy` (sınırsız, her özellik açık) + `active` olur: erişim
--    kısıtlanmaz. API satırı olmayan organizasyonu da `legacy` sayar.
--  * Uygulama rolü tabloya YAZAMAZ (yalnız okur, RLS: kendi kiracısı ve üyesi). Yazma yalnız iki dar SECURITY DEFINER
--    işlevle: yeni organizasyon için denemeyi başlatma (sahip, satır yokken, bir kez) ve platform yöneticisinin plan
--    değişikliği (K110–K113 kapısı app.platform_gate, platform denetim kaydı aynı işlemde). Silme yok.

CREATE TABLE app.organization_subscription (
  tenant_id uuid PRIMARY KEY REFERENCES public.organization (id) ON DELETE RESTRICT,
  plan_id text NOT NULL CHECK (plan_id ~ '^[a-z][a-z0-9_]{0,39}$'),
  status text NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'canceled')),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Son değiştiren platform yöneticisi; null = sistem (migrasyon, deneme başlangıcı).
  updated_by text REFERENCES public.auth_user (id) ON DELETE RESTRICT,
  CONSTRAINT organization_subscription_trial_check CHECK (
    (trial_started_at IS NULL) = (trial_ends_at IS NULL)
    AND (trial_ends_at IS NULL OR trial_ends_at > trial_started_at)
    AND (status <> 'trialing' OR trial_ends_at IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE app.organization_subscription ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.organization_subscription FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON app.organization_subscription TO accrora_app;
--> statement-breakpoint
CREATE POLICY organization_subscription_select ON app.organization_subscription FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IS NOT NULL);
--> statement-breakpoint
-- Mevcut her organizasyon: legacy (sınırsız), etkin.
INSERT INTO app.organization_subscription (tenant_id, plan_id, status)
SELECT id, 'legacy', 'active' FROM public.organization;
--> statement-breakpoint

-- Yeni organizasyonun denemesi: API organizasyonu kurduğu işlemde çağırır (plan ve gün yapılandırmadan). Yalnız
-- organizasyonun sahibi, yalnız kendi kiracı bağlamında ve yalnız henüz satır yokken: deneme yeniden başlatılamaz/uzatılamaz.
CREATE FUNCTION app.subscription_start_trial(p_tenant uuid, p_plan text, p_days integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_tenant IS NULL OR p_tenant IS DISTINCT FROM app.current_tenant_id() OR app.member_role(p_tenant) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'subscription_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 365 OR p_plan IS NULL OR p_plan !~ '^[a-z][a-z0-9_]{0,39}$' THEN
    RAISE EXCEPTION 'invalid_trial' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.organization o WHERE o.id = p_tenant FOR UPDATE;
  IF EXISTS (SELECT 1 FROM app.organization_subscription s WHERE s.tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'subscription_exists' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.organization_subscription (tenant_id, plan_id, status, trial_started_at, trial_ends_at)
  VALUES (p_tenant, p_plan, 'trialing', v_now, v_now + make_interval(days => p_days));
END;
$$;
--> statement-breakpoint

-- Kullanım sayaçları (hakların ölçümü): yalnız kendi kiracı bağlamında ve üyesine. RLS'den bağımsız tam sayım (rolün
-- göremediği taslaklar da sayılır). Ay, organizasyonun saat dilimindeki takvim ayıdır.
--  members: üyeler + bekleyen (kabul edilmemiş, iptal edilmemiş, süresi dolmamış) davetler
--  sales_invoices_month: bu ay oluşturulan satış faturaları (taslak dahil; dekont ve tedarikçi faturası sayılmaz)
CREATE FUNCTION app.subscription_usage(p_tenant uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tz text;
  v_from timestamptz;
BEGIN
  IF p_tenant IS NULL OR p_tenant IS DISTINCT FROM app.current_tenant_id() OR app.member_role(p_tenant) IS NULL THEN
    RAISE EXCEPTION 'subscription_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT o.timezone INTO v_tz FROM public.organization o WHERE o.id = p_tenant;
  v_from := date_trunc('month', clock_timestamp() AT TIME ZONE v_tz) AT TIME ZONE v_tz;
  RETURN jsonb_build_object(
    'members',
      (SELECT count(*) FROM public.membership m WHERE m.tenant_id = p_tenant)
      + (SELECT count(*) FROM public.invitation i WHERE i.tenant_id = p_tenant
           AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp()),
    'sales_invoices_month',
      (SELECT count(*) FROM public.invoice v WHERE v.tenant_id = p_tenant AND v.kind = 'sales' AND v.created_at >= v_from));
END;
$$;
--> statement-breakpoint

-- Platform yöneticisi: görüntüleme ve değiştirme (K110–K113 kapısı; reddedilen istek kayıt yazmaz). Mali veri yok.
CREATE FUNCTION app.platform_subscription_get(p_session_id text, p_ip inet, p_user_agent text, p_tenant uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  r record;
BEGIN
  PERFORM app.platform_gate(p_session_id, 'platform.subscription.view', jsonb_build_object('organization_id', p_tenant), p_ip, p_user_agent);
  SELECT o.id, o.display_name, s.plan_id, s.status, s.trial_started_at, s.trial_ends_at, s.updated_at
    INTO r
    FROM public.organization o LEFT JOIN app.organization_subscription s ON s.tenant_id = o.id
   WHERE o.id = p_tenant;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'name', r.display_name, 'plan_id', r.plan_id, 'status', r.status,
    'trial_started_at', r.trial_started_at, 'trial_ends_at', r.trial_ends_at, 'updated_at', r.updated_at);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION app.platform_subscription_set(p_session_id text, p_ip inet, p_user_agent text, p_tenant uuid,
  p_plan text, p_status text, p_trial_days integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_admin text;
  v_now timestamptz := clock_timestamp();
  r record;
BEGIN
  IF p_plan IS NULL OR p_plan !~ '^[a-z][a-z0-9_]{0,39}$' OR p_status IS NULL
     OR p_status NOT IN ('trialing', 'active', 'past_due', 'canceled')
     OR (p_status = 'trialing') <> (p_trial_days IS NOT NULL)
     OR (p_trial_days IS NOT NULL AND p_trial_days NOT BETWEEN 1 AND 365) THEN
    RAISE EXCEPTION 'invalid_subscription' USING ERRCODE = '22023';
  END IF;
  v_admin := app.platform_gate(p_session_id, 'platform.subscription.set',
    jsonb_build_object('organization_id', p_tenant, 'plan_id', p_plan, 'status', p_status, 'trial_days', p_trial_days), p_ip, p_user_agent);
  PERFORM 1 FROM public.organization o WHERE o.id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO app.organization_subscription AS s (tenant_id, plan_id, status, trial_started_at, trial_ends_at, updated_by)
  VALUES (p_tenant, p_plan, p_status,
    CASE WHEN p_status = 'trialing' THEN v_now END,
    CASE WHEN p_status = 'trialing' THEN v_now + make_interval(days => p_trial_days) END, v_admin)
  ON CONFLICT (tenant_id) DO UPDATE
    SET plan_id = excluded.plan_id, status = excluded.status,
        -- Yeni deneme yeni tarihler alır; deneme dışı durumda geçmiş deneme tarihleri bilgi olarak kalır.
        trial_started_at = CASE WHEN excluded.status = 'trialing' THEN excluded.trial_started_at ELSE s.trial_started_at END,
        trial_ends_at = CASE WHEN excluded.status = 'trialing' THEN excluded.trial_ends_at ELSE s.trial_ends_at END,
        updated_at = v_now, updated_by = v_admin;
  SELECT o.id, o.display_name, s.plan_id, s.status, s.trial_started_at, s.trial_ends_at, s.updated_at
    INTO r
    FROM public.organization o JOIN app.organization_subscription s ON s.tenant_id = o.id
   WHERE o.id = p_tenant;
  RETURN jsonb_build_object('id', r.id, 'name', r.display_name, 'plan_id', r.plan_id, 'status', r.status,
    'trial_started_at', r.trial_started_at, 'trial_ends_at', r.trial_ends_at, 'updated_at', r.updated_at);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.subscription_start_trial(uuid, text, integer), app.subscription_usage(uuid),
  app.platform_subscription_get(text, inet, text, uuid),
  app.platform_subscription_set(text, inet, text, uuid, text, text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.subscription_start_trial(uuid, text, integer), app.subscription_usage(uuid),
  app.platform_subscription_get(text, inet, text, uuid),
  app.platform_subscription_set(text, inet, text, uuid, text, text, integer) TO accrora_app;
