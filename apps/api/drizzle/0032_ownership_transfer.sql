-- Sahiplik devri ve tek sahip kuralı (DECISIONS K171; K162 önerisinin uygulaması). 0000–0031 değiştirilmez.
--
-- 1) Tek sahip: bir organizasyonda en çok bir 'owner' satırı. Dışlama kısıtı DEFERRABLE INITIALLY IMMEDIATE: deyim
--    sonunda denetlenir, böylece devir tek UPDATE ile iki satırı (eski sahip → admin, hedef → owner) değiştirebilir;
--    eşzamanlı işlemler kısıtta birbirini bekler (yalıtım düzeyinden bağımsız). En az bir sahip kuralı
--    (app.ensure_owner_remains, 0005) aynen sürer: ikisi birlikte "tam olarak bir sahip".
--    Mevcut veride iki sahipli organizasyon varsa migrasyon durur (veri değiştirilmez; önce elle karar verilmeli).
DO $$
DECLARE
  v_count int;
BEGIN
  SELECT count(*) INTO v_count FROM (
    SELECT tenant_id FROM public.membership WHERE role = 'owner' GROUP BY tenant_id HAVING count(*) > 1
  ) s;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'single_owner_migration: % organization(s) have more than one owner; resolve before migrating', v_count;
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE public.membership ADD CONSTRAINT membership_single_owner
  EXCLUDE USING btree (tenant_id WITH =) WHERE (role = 'owner') DEFERRABLE INITIALLY IMMEDIATE;
--> statement-breakpoint

-- 2) Devir: yalnız mevcut sahip (app.current_user_id()), aynı organizasyonun e-postası doğrulanmış üyesine.
--    Kimlik doğrulama (parola, 2FA) ve açık onay API'de; burada yetki, hedef ve tek sahip kuralı.
--    Eşzamanlılık: önce organizasyon satırı kilitlenir (ensure_owner_remains ile aynı yöntem). READ COMMITTED'da ikinci
--    işlem bekler, sonra sahiplik denetimini yeni anlık görüntüyle yapar ve `not_owner` alır; daha sıkı yalıtımda
--    serileştirme hatası (40001). Sahip ve hedef satırları ayrıca FOR UPDATE ile kilitlenir (hedefin eşzamanlı silinmesi
--    veya rol değişimi). İki satır tek deyimde değişir: hiçbir anda 0 veya 2 sahip görünmez.
CREATE FUNCTION app.transfer_ownership(p_tenant uuid, p_target text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
  v_role text;
  v_target_role text;
  v_verified boolean;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  IF p_tenant IS NULL OR p_tenant IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'not_owner' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.organization o SET updated_at = now() WHERE o.id = p_tenant;
  SELECT m.role INTO v_role FROM public.membership m
   WHERE m.tenant_id = p_tenant AND m.user_id = v_user FOR UPDATE;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'not_owner' USING ERRCODE = 'P0001';
  END IF;
  IF p_target IS NULL OR p_target = v_user THEN
    RAISE EXCEPTION 'invalid_target' USING ERRCODE = 'P0001';
  END IF;
  SELECT m.role, u.email_verified INTO v_target_role, v_verified
    FROM public.membership m JOIN public.auth_user u ON u.id = m.user_id
   WHERE m.tenant_id = p_tenant AND m.user_id = p_target FOR UPDATE OF m;
  IF v_target_role IS NULL THEN
    RAISE EXCEPTION 'invalid_target' USING ERRCODE = 'P0001';
  END IF;
  IF NOT coalesce(v_verified, false) THEN
    RAISE EXCEPTION 'target_not_verified' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.membership m
     SET role = CASE WHEN m.user_id = v_user THEN 'admin' ELSE 'owner' END, updated_at = now()
   WHERE m.tenant_id = p_tenant AND m.user_id IN (v_user, p_target);
  RETURN v_target_role;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.transfer_ownership(uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.transfer_ownership(uuid, text) TO accrora_app;
