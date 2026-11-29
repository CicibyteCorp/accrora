-- Platform yönetim paneli (DECISIONS K110–K112). 0000–0019 değiştirilmez. Yeni tablolar `app` şemasında (Drizzle
-- şemasının dışında, 0017 gibi elle yazılmış); uygulama rolünün tablolara hiçbir yetkisi yoktur, yalnız aşağıdaki dar
-- SECURITY DEFINER fonksiyonları çağrılır. RLS genel olarak atlanmaz: fonksiyonlar yalnız organizasyon ve kullanıcı
-- üst verisini (ad, tarih, üye sayısı, durum, doğrulama/2FA durumu, giriş yöntemi) döndürür; defter, yevmiye, belge,
-- fatura, ödeme, tutar, ek ve banka tablolarına hiç dokunmaz.
--
-- 1) Oturumun ikinci adımı geçtiğinin kanıtı: Better Auth 2FA eklentisinin giriş dalında (two_factor çerezi, oturumsuz
--    istek) /two-factor/verify-totp veya /two-factor/verify-backup-code yeni oturum açtığında sunucu bu tabloya bir
--    satır yazar (auth.ts). Satır, o anki 2FA kaydına (auth_two_factor.id) bağlıdır: 2FA kapatılınca kayıt silinir,
--    satır da kendiliğinden gider; yeniden açılan 2FA yeni kayıt kimliği taşır, eski oturumlar kanıtsız kalır.
CREATE TABLE app.session_second_factor (
  session_id text PRIMARY KEY REFERENCES public.auth_session(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES public.auth_user(id) ON DELETE CASCADE,
  two_factor_id text NOT NULL REFERENCES public.auth_two_factor(id) ON DELETE CASCADE,
  method text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT session_second_factor_method_check CHECK (method IN ('totp', 'backup_code'))
);
--> statement-breakpoint
CREATE INDEX session_second_factor_two_factor_idx ON app.session_second_factor (two_factor_id);
--> statement-breakpoint
CREATE INDEX session_second_factor_user_idx ON app.session_second_factor (user_id);
--> statement-breakpoint
ALTER TABLE app.session_second_factor ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.session_second_factor FROM PUBLIC;
--> statement-breakpoint

-- 2) Platform düzeyindeki denetim kaydı: kiracıya bağlı değildir (audit_log kiracı politikasına girmez), yalnız eklenir
--    (güncelleme, silme ve boşaltma tetikleyiciyle reddedilir; sahibe karşı da). Yalnız fonksiyonlar yazar.
CREATE TABLE app.platform_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id text NOT NULL,
  action text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT platform_audit_log_action_check CHECK (action ~ '^platform\.[a-z_]+\.[a-z_]+$'),
  CONSTRAINT platform_audit_log_user_agent_check CHECK (user_agent IS NULL OR length(user_agent) <= 500)
);
--> statement-breakpoint
CREATE INDEX platform_audit_log_actor_created_idx ON app.platform_audit_log (actor_user_id, created_at);
--> statement-breakpoint
ALTER TABLE app.platform_audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.platform_audit_log FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER platform_audit_log_no_update_delete
BEFORE UPDATE OR DELETE ON app.platform_audit_log
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER platform_audit_log_no_truncate
BEFORE TRUNCATE ON app.platform_audit_log
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint

-- İkinci adım kanıtını yazar. Yalnız yeni açılmış (2 dakikadan genç) bir oturum için ve kullanıcının 2FA'sı açık ve
-- doğrulanmışsa; aksi false (satır yok). Aynı oturuma ikinci yazım bir şey değiştirmez.
CREATE FUNCTION app.platform_mark_second_factor(p_session_id text, p_method text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text;
  v_two_factor text;
BEGIN
  IF p_method IS NULL OR p_method NOT IN ('totp', 'backup_code') THEN
    RETURN false;
  END IF;
  SELECT s.user_id, t.id INTO v_user, v_two_factor
    FROM public.auth_session s
    JOIN public.auth_user u ON u.id = s.user_id
    JOIN public.auth_two_factor t ON t.user_id = s.user_id
   WHERE s.id = p_session_id
     AND s.created_at >= clock_timestamp() - interval '2 minutes'
     AND s.expires_at > clock_timestamp()
     AND u.two_factor_enabled IS TRUE
     AND t.verified IS NOT FALSE
   ORDER BY t.id
   LIMIT 1;
  IF v_user IS NULL THEN
    RETURN false;
  END IF;
  INSERT INTO app.session_second_factor (session_id, user_id, two_factor_id, method)
  VALUES (p_session_id, v_user, v_two_factor, p_method)
  ON CONFLICT (session_id) DO NOTHING;
  RETURN true;
END;
$$;
--> statement-breakpoint

-- Oturum ikinci adımı geçti mi: kanıt satırı var, oturum süresi dolmamış, kullanıcının 2FA'sı şu an açık ve kanıt
-- şu anki 2FA kaydına bağlı. (E-posta doğrulaması ayrı koşuldur; veri fonksiyonlarının kapısı onu da ister.)
CREATE FUNCTION app.platform_session_second_factor(p_session_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.session_second_factor m
      JOIN public.auth_session s ON s.id = m.session_id AND s.user_id = m.user_id
      JOIN public.auth_user u ON u.id = m.user_id
      JOIN public.auth_two_factor t ON t.id = m.two_factor_id AND t.user_id = m.user_id
     WHERE m.session_id = p_session_id
       AND s.expires_at > clock_timestamp()
       AND u.two_factor_enabled IS TRUE
       AND t.verified IS NOT FALSE
  )
$$;
--> statement-breakpoint

-- Veri fonksiyonlarının ortak kapısı (uygulamaya açık değil): oturum geçerli, e-posta doğrulanmış, 2FA açık ve bu
-- oturum ikinci adımı geçmiş olmalı; aksi 'platform_forbidden'. Yönetici listesi (ortam değişkeni) yalnız API'dedir;
-- veritabanı ikinci engel olarak oturumun kendisini denetler. Erişim kaydı aynı işlemde yazılır: kayıtsız veri yok.
CREATE FUNCTION app.platform_gate(p_session_id text, p_action text, p_metadata jsonb, p_ip inet, p_user_agent text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text;
BEGIN
  SELECT s.user_id INTO v_user
    FROM public.auth_session s JOIN public.auth_user u ON u.id = s.user_id
   WHERE s.id = p_session_id AND u.email_verified IS TRUE;
  IF v_user IS NULL OR NOT app.platform_session_second_factor(p_session_id) THEN
    RAISE EXCEPTION 'platform_forbidden' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.platform_audit_log (actor_user_id, action, metadata, ip_address, user_agent)
  VALUES (v_user, p_action, coalesce(p_metadata, '{}'::jsonb), p_ip, left(p_user_agent, 500));
  RETURN v_user;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION app.platform_like_pattern(p_search text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN p_search IS NULL OR p_search = '' THEN NULL
    ELSE '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%' END
$$;
--> statement-breakpoint

CREATE FUNCTION app.platform_check_page(p_search text, p_limit integer, p_offset integer)
RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 50000
     OR (p_search IS NOT NULL AND length(p_search) > 100) THEN
    RAISE EXCEPTION 'platform_page_invalid' USING ERRCODE = 'P0001';
  END IF;
END;
$$;
--> statement-breakpoint

-- Organizasyonlar: kimlik, görünen ad, kuruluş tarihi, üye sayısı, durum. Başka sütun yok.
CREATE FUNCTION app.platform_organizations(p_session_id text, p_ip inet, p_user_agent text, p_search text, p_limit integer, p_offset integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_pattern text := app.platform_like_pattern(p_search);
  v_total bigint;
  v_items jsonb;
BEGIN
  PERFORM app.platform_check_page(p_search, p_limit, p_offset);
  PERFORM app.platform_gate(p_session_id, 'platform.organizations.list',
    jsonb_build_object('limit', p_limit, 'offset', p_offset, 'search', v_pattern IS NOT NULL), p_ip, p_user_agent);
  SELECT count(*) INTO v_total FROM public.organization o
   WHERE v_pattern IS NULL OR o.display_name ILIKE v_pattern ESCAPE '\';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'name', r.display_name, 'created_at', r.created_at, 'member_count', r.member_count, 'status', r.status)
           ORDER BY r.created_at DESC, r.id), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT o.id, o.display_name, o.created_at, o.status,
             (SELECT count(*) FROM public.membership m WHERE m.tenant_id = o.id)::integer AS member_count
        FROM public.organization o
       WHERE v_pattern IS NULL OR o.display_name ILIKE v_pattern ESCAPE '\'
       ORDER BY o.created_at DESC, o.id
       LIMIT p_limit OFFSET p_offset
    ) r;
  RETURN jsonb_build_object('total', v_total, 'items', v_items);
END;
$$;
--> statement-breakpoint

-- Kullanıcılar: kimlik, ad, e-posta, doğrulama, 2FA, giriş yöntemleri (parola/google), kayıt tarihi. Parola özeti,
-- 2FA sırrı, yedek kodlar, oturum belirteci ve sağlayıcı hesap kimliği döndürülmez.
CREATE FUNCTION app.platform_users(p_session_id text, p_ip inet, p_user_agent text, p_search text, p_limit integer, p_offset integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_pattern text := app.platform_like_pattern(p_search);
  v_total bigint;
  v_items jsonb;
BEGIN
  PERFORM app.platform_check_page(p_search, p_limit, p_offset);
  PERFORM app.platform_gate(p_session_id, 'platform.users.list',
    jsonb_build_object('limit', p_limit, 'offset', p_offset, 'search', v_pattern IS NOT NULL), p_ip, p_user_agent);
  SELECT count(*) INTO v_total FROM public.auth_user u
   WHERE v_pattern IS NULL OR u.email ILIKE v_pattern ESCAPE '\' OR u.name ILIKE v_pattern ESCAPE '\';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'name', r.name, 'email', r.email, 'email_verified', r.email_verified,
           'two_factor_enabled', r.two_factor_enabled, 'has_password', r.has_password, 'has_google', r.has_google,
           'created_at', r.created_at)
           ORDER BY r.created_at DESC, r.id), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT u.id, u.name, u.email, u.email_verified, coalesce(u.two_factor_enabled, false) AS two_factor_enabled, u.created_at,
             EXISTS (SELECT 1 FROM public.auth_account a WHERE a.user_id = u.id AND a.provider_id = 'credential') AS has_password,
             EXISTS (SELECT 1 FROM public.auth_account a WHERE a.user_id = u.id AND a.provider_id = 'google') AS has_google
        FROM public.auth_user u
       WHERE v_pattern IS NULL OR u.email ILIKE v_pattern ESCAPE '\' OR u.name ILIKE v_pattern ESCAPE '\'
       ORDER BY u.created_at DESC, u.id
       LIMIT p_limit OFFSET p_offset
    ) r;
  RETURN jsonb_build_object('total', v_total, 'items', v_items);
END;
$$;
--> statement-breakpoint

-- Sistem sağlığının veritabanı kısmı: uygulanmış migrasyon sayısı ve sonuncusunun zaman damgası (journal "when").
-- Fonksiyonun yanıt vermesi veritabanına ulaşıldığını da gösterir.
CREATE FUNCTION app.platform_health(p_session_id text, p_ip inet, p_user_agent text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_count integer;
  v_latest bigint;
BEGIN
  PERFORM app.platform_gate(p_session_id, 'platform.health.view', '{}'::jsonb, p_ip, p_user_agent);
  SELECT count(*)::integer, max(created_at)::bigint INTO v_count, v_latest FROM drizzle.__drizzle_migrations;
  RETURN jsonb_build_object('migrations_applied', v_count, 'latest_migration_at', v_latest);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  app.platform_mark_second_factor(text, text), app.platform_session_second_factor(text),
  app.platform_gate(text, text, jsonb, inet, text), app.platform_like_pattern(text),
  app.platform_check_page(text, integer, integer),
  app.platform_organizations(text, inet, text, text, integer, integer),
  app.platform_users(text, inet, text, text, integer, integer),
  app.platform_health(text, inet, text)
FROM PUBLIC;
--> statement-breakpoint
-- Kapı, desen ve sayfa denetimi yalnız fonksiyonların içinden (sahip yetkisiyle) çağrılır; uygulamaya verilmez.
GRANT EXECUTE ON FUNCTION
  app.platform_mark_second_factor(text, text), app.platform_session_second_factor(text),
  app.platform_organizations(text, inet, text, text, integer, integer),
  app.platform_users(text, inet, text, text, integer, integer),
  app.platform_health(text, inet, text)
TO accrora_app;
