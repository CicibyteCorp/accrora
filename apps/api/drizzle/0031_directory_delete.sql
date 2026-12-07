-- Rehber: sahibin kendi profilini silmesi ve kullanıcıya bağlı kilit (DECISIONS K168–K170). 0000–0030 değiştirilmez.
--
-- 1) Kilit profil satırından kullanıcıya bağlı ayrı kayda taşınır (K169): profil silinse de kilit kalır; silip yeniden
--    açıp yayımlamak kilidi aşamaz. Kilit kayıtları silinmez; kilit açma `unlocked_*` alanlarını doldurur (geçmiş kalır).
CREATE TABLE app.directory_lock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES public.auth_user(id) ON DELETE RESTRICT,
  -- Kilitlendiği andaki profil kimliği (destek talebindeki directory:<kimlik>); profil silinince de çözülür.
  profile_id uuid NOT NULL,
  locked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  locked_by text NOT NULL REFERENCES public.auth_user(id) ON DELETE RESTRICT,
  reason text NOT NULL,
  unlocked_at timestamptz,
  unlocked_by text REFERENCES public.auth_user(id) ON DELETE RESTRICT,
  unlock_reason text,
  CONSTRAINT directory_lock_reason_check CHECK (length(reason) BETWEEN 1 AND 500 AND reason !~ '[\x01-\x09\x0b-\x1f\x7f]'),
  CONSTRAINT directory_lock_unlock_check CHECK (
    (unlocked_at IS NULL AND unlocked_by IS NULL AND unlock_reason IS NULL)
    OR (unlocked_at IS NOT NULL AND unlocked_by IS NOT NULL AND length(unlock_reason) BETWEEN 1 AND 500
        AND unlock_reason !~ '[\x01-\x09\x0b-\x1f\x7f]'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX directory_lock_active_user_idx ON app.directory_lock (user_id) WHERE unlocked_at IS NULL;
--> statement-breakpoint
CREATE INDEX directory_lock_profile_idx ON app.directory_lock (profile_id);
--> statement-breakpoint
INSERT INTO app.directory_lock (user_id, profile_id, locked_at, locked_by, reason)
SELECT user_id, id, locked_at, locked_by, locked_reason FROM app.directory_profile WHERE locked_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.directory_lock ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.directory_lock FROM PUBLIC;
--> statement-breakpoint
-- Uygulama rolü yalnız kendi kilit kayıtlarını OKUR; ekleme, değiştirme, silme yok (yalnız yönetici fonksiyonu yazar).
GRANT SELECT ON app.directory_lock TO accrora_app;
--> statement-breakpoint
CREATE POLICY directory_lock_select ON app.directory_lock FOR SELECT TO accrora_app USING (user_id = app.current_user_id());
--> statement-breakpoint
ALTER TABLE app.directory_profile DROP CONSTRAINT directory_profile_lock_check;
--> statement-breakpoint
ALTER TABLE app.directory_profile DROP COLUMN locked_at, DROP COLUMN locked_reason, DROP COLUMN locked_by;
--> statement-breakpoint

-- 2) Etkin kilit varken yayın veritabanında imkânsız (her ekleme/güncellemede, kim yazarsa yazsın).
CREATE FUNCTION app.directory_profile_lock_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.published AND EXISTS (SELECT 1 FROM app.directory_lock l WHERE l.user_id = NEW.user_id AND l.unlocked_at IS NULL) THEN
    RAISE EXCEPTION 'directory_profile_locked' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER directory_profile_lock_guard BEFORE INSERT OR UPDATE ON app.directory_profile
FOR EACH ROW EXECUTE FUNCTION app.directory_profile_lock_guard();
--> statement-breakpoint

-- 3) Sahip yalnız kendi profilini siler (K168). Silme profil verisini kaldırır; kilit ve denetim kaydı kalır.
GRANT DELETE ON app.directory_profile TO accrora_app;
--> statement-breakpoint
CREATE POLICY directory_profile_delete ON app.directory_profile FOR DELETE TO accrora_app USING (user_id = app.current_user_id());
--> statement-breakpoint

-- 4) Rehber denetim kaydı (yalnız eklenir; profil içeriği YOK: yalnız kim, ne, hangi profil kimliği, ne zaman).
CREATE TABLE app.directory_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  actor_user_id text,
  action text NOT NULL,
  profile_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT directory_audit_log_action_check CHECK (action ~ '^directory\.[a-z_]+\.[a-z_]+$')
);
--> statement-breakpoint
CREATE INDEX directory_audit_log_user_idx ON app.directory_audit_log (user_id, created_at);
--> statement-breakpoint
ALTER TABLE app.directory_audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.directory_audit_log FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER directory_audit_log_no_update_delete BEFORE UPDATE OR DELETE ON app.directory_audit_log
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER directory_audit_log_no_truncate BEFORE TRUNCATE ON app.directory_audit_log
FOR EACH STATEMENT EXECUTE FUNCTION app.audit_log_append_only();
--> statement-breakpoint
CREATE FUNCTION app.directory_profile_audit_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO app.directory_audit_log (user_id, actor_user_id, action, profile_id)
  VALUES (OLD.user_id, nullif(app.current_user_id(), ''), 'directory.profile.deleted', OLD.id);
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER directory_profile_audit_delete AFTER DELETE ON app.directory_profile
FOR EACH ROW EXECUTE FUNCTION app.directory_profile_audit_delete();
--> statement-breakpoint

-- 5) Yönetici fonksiyonları kullanıcıya bağlı kilide göre yeniden yazılır (imzalar aynı). Profil kimliği önce canlı
--    profilden, yoksa o kimlikle açılmış kilit kaydından kullanıcıya çözülür: silinmiş profilin talebi de açılır.
CREATE OR REPLACE FUNCTION app.platform_directory_get(p_session_id text, p_ip inet, p_user_agent text, p_profile_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text;
  v_profile app.directory_profile;
  v_lock app.directory_lock;
  v_owner jsonb;
BEGIN
  PERFORM app.platform_gate(p_session_id, 'platform.directory.view', jsonb_build_object('profile_id', p_profile_id), p_ip, p_user_agent);
  SELECT * INTO v_profile FROM app.directory_profile WHERE id = p_profile_id;
  v_user := v_profile.user_id;
  IF v_user IS NULL THEN
    SELECT user_id INTO v_user FROM app.directory_lock WHERE profile_id = p_profile_id ORDER BY locked_at DESC LIMIT 1;
  END IF;
  IF v_user IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_lock FROM app.directory_lock WHERE user_id = v_user AND unlocked_at IS NULL;
  SELECT jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email) INTO v_owner FROM public.auth_user u WHERE u.id = v_user;
  RETURN jsonb_build_object(
    'id', p_profile_id, 'deleted', v_profile.id IS NULL,
    'kind', v_profile.kind, 'display_name', v_profile.display_name, 'country', v_profile.country, 'city', v_profile.city,
    'languages', to_jsonb(v_profile.languages), 'title', v_profile.title, 'email', v_profile.contact_email,
    'phone', v_profile.contact_phone, 'website', v_profile.website, 'published', coalesce(v_profile.published, false),
    'published_at', v_profile.published_at, 'updated_at', v_profile.updated_at,
    'locked_at', v_lock.locked_at, 'locked_reason', v_lock.reason,
    'locked_by_name', (SELECT name FROM public.auth_user WHERE id = v_lock.locked_by),
    'owner', v_owner);
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.platform_directory_set_lock(p_session_id text, p_ip inet, p_user_agent text, p_profile_id uuid, p_lock boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_admin text;
  v_user text;
  v_active uuid;
  v_published boolean;
  v_at timestamptz;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR p_reason ~ '[\x01-\x09\x0b-\x1f\x7f]' THEN
    RAISE EXCEPTION 'invalid_reason' USING ERRCODE = '22023';
  END IF;
  v_admin := app.platform_gate(p_session_id, CASE WHEN p_lock THEN 'platform.directory.lock' ELSE 'platform.directory.unlock' END,
    jsonb_build_object('profile_id', p_profile_id, 'reason', btrim(p_reason)), p_ip, p_user_agent);
  SELECT user_id INTO v_user FROM app.directory_profile WHERE id = p_profile_id;
  IF v_user IS NULL THEN
    SELECT user_id INTO v_user FROM app.directory_lock WHERE profile_id = p_profile_id ORDER BY locked_at DESC LIMIT 1;
  END IF;
  IF v_user IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('directory_lock:' || v_user));
  SELECT id INTO v_active FROM app.directory_lock WHERE user_id = v_user AND unlocked_at IS NULL;
  IF (v_active IS NOT NULL) = p_lock THEN
    RETURN jsonb_build_object('conflict', true);
  END IF;
  IF p_lock THEN
    INSERT INTO app.directory_lock (user_id, profile_id, locked_by, reason) VALUES (v_user, p_profile_id, v_admin, btrim(p_reason))
    RETURNING locked_at INTO v_at;
    UPDATE app.directory_profile SET published = false, updated_at = clock_timestamp() WHERE user_id = v_user AND published;
  ELSE
    UPDATE app.directory_lock SET unlocked_at = clock_timestamp(), unlocked_by = v_admin, unlock_reason = btrim(p_reason) WHERE id = v_active;
  END IF;
  SELECT published INTO v_published FROM app.directory_profile WHERE user_id = v_user;
  RETURN jsonb_build_object('id', p_profile_id, 'published', coalesce(v_published, false), 'locked_at', v_at, 'locked_reason',
    CASE WHEN p_lock THEN btrim(p_reason) END);
END;
$$;
--> statement-breakpoint
-- Tetikleyici fonksiyonları (SECURITY DEFINER) herkese çalıştırılamaz (rls.test.ts kuralı).
REVOKE ALL ON FUNCTION app.directory_profile_lock_guard(), app.directory_profile_audit_delete() FROM PUBLIC;
