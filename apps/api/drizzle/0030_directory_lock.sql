-- Rehber denetimi (DECISIONS K164–K167). 0000–0029 değiştirilmez.
--
-- Platform yöneticisi yayımlanmış bir rehber profilini gerekçeyle "yayından kaldırır + kilitler" ve gerekçeyle kilidi
-- açar. Kilit sütunlarını accrora_app YAZAMAZ: 0029 yalnız sayılan sütunlara INSERT/UPDATE yetkisi verdi; yeni sütunlara
-- yetki verilmez. Yazmanın tek yolu aşağıdaki SECURITY DEFINER fonksiyonudur (oturumu app.platform_gate ile yeniden
-- denetler, platform denetim kaydını aynı işlemde yazar). Kilitliyken yayın veritabanında da imkânsızdır (CHECK). Silme yok.
ALTER TABLE app.directory_profile ADD COLUMN locked_at timestamptz;
--> statement-breakpoint
ALTER TABLE app.directory_profile ADD COLUMN locked_reason text;
--> statement-breakpoint
ALTER TABLE app.directory_profile ADD COLUMN locked_by text REFERENCES public.auth_user(id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE app.directory_profile ADD CONSTRAINT directory_profile_lock_check CHECK (
  (locked_at IS NULL AND locked_reason IS NULL AND locked_by IS NULL)
  OR (locked_at IS NOT NULL AND locked_by IS NOT NULL AND NOT published
      AND length(locked_reason) BETWEEN 1 AND 500 AND locked_reason !~ '[\x01-\x09\x0b-\x1f\x7f]'));
--> statement-breakpoint

-- Görüntüleme (yönetici): profil, sahibi ve kilit durumu; erişim kaydı 'platform.directory.view'.
CREATE FUNCTION app.platform_directory_get(p_session_id text, p_ip inet, p_user_agent text, p_profile_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM app.platform_gate(p_session_id, 'platform.directory.view', jsonb_build_object('profile_id', p_profile_id), p_ip, p_user_agent);
  SELECT jsonb_build_object(
    'id', p.id, 'kind', p.kind, 'display_name', p.display_name, 'country', p.country, 'city', p.city, 'languages', to_jsonb(p.languages),
    'title', p.title, 'email', p.contact_email, 'phone', p.contact_phone, 'website', p.website, 'published', p.published,
    'published_at', p.published_at, 'updated_at', p.updated_at, 'locked_at', p.locked_at, 'locked_reason', p.locked_reason,
    'locked_by_name', lb.name,
    'owner', jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email))
    INTO v
    FROM app.directory_profile p
    JOIN public.auth_user u ON u.id = p.user_id
    LEFT JOIN public.auth_user lb ON lb.id = p.locked_by
   WHERE p.id = p_profile_id;
  RETURN v;
END;
$$;
--> statement-breakpoint

-- Kilitle (p_lock = true: yayından kaldırır) veya kilidi aç (false: yayın kapalı kalır). Gerekçe zorunlu, denetim
-- kaydında. Dönüş: null → profil yok; 'conflict' → zaten kilitli / kilitli değil; aksi profilin yeni durumu.
CREATE FUNCTION app.platform_directory_set_lock(p_session_id text, p_ip inet, p_user_agent text, p_profile_id uuid, p_lock boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_admin text;
  v_locked boolean;
  r record;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR p_reason ~ '[\x01-\x09\x0b-\x1f\x7f]' THEN
    RAISE EXCEPTION 'invalid_reason' USING ERRCODE = '22023';
  END IF;
  v_admin := app.platform_gate(p_session_id, CASE WHEN p_lock THEN 'platform.directory.lock' ELSE 'platform.directory.unlock' END,
    jsonb_build_object('profile_id', p_profile_id, 'reason', btrim(p_reason)), p_ip, p_user_agent);
  SELECT locked_at IS NOT NULL INTO v_locked FROM app.directory_profile WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_locked = p_lock THEN
    RETURN jsonb_build_object('conflict', true);
  END IF;
  IF p_lock THEN
    UPDATE app.directory_profile
       SET published = false, locked_at = clock_timestamp(), locked_reason = btrim(p_reason), locked_by = v_admin, updated_at = clock_timestamp()
     WHERE id = p_profile_id
    RETURNING * INTO r;
  ELSE
    UPDATE app.directory_profile
       SET locked_at = NULL, locked_reason = NULL, locked_by = NULL, updated_at = clock_timestamp()
     WHERE id = p_profile_id
    RETURNING * INTO r;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'published', r.published, 'locked_at', r.locked_at, 'locked_reason', r.locked_reason);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.platform_directory_get(text, inet, text, uuid), app.platform_directory_set_lock(text, inet, text, uuid, boolean, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.platform_directory_get(text, inet, text, uuid), app.platform_directory_set_lock(text, inet, text, uuid, boolean, text) TO accrora_app;
