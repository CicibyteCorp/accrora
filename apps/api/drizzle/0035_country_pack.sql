-- Ülke paketi (K187–K193, A38–A41). Paket içeriği (öğeler, kaynaklar, sürümler) kodda, packages/core/src/country-packs;
-- veritabanı yalnız şirketin kabul ettiği sürümü (organization.country_pack_id/version, K132) ve benimsediği öğelerin
-- kaydını (country_pack_adoption) tutar. Paket hiçbir kaydı kendiliğinden oluşturmaz veya değiştirmez.
--  * Uygulama rolü country_pack_* sütunlarını yazamaz (0023); tek yol app.set_country_pack: yalnız sahip/yönetici, yalnız
--    kendi kiracısı, iyimser denetimle (beklenen sürüm değiştiyse çakışma). Sürüm yalnız bu çağrıyla değişir.
--  * Benimseme kaydı yalnız eklenir; şirketin o an kabul ettiği sürümden olmalı (organizasyon satırı paylaşımlı
--    kilitlenir: sürüm değişimiyle sıralanır). Hedef kayıt (hesap, vergi oranı) şirketindir; kayıt ona dokunmaz.

CREATE TABLE public.country_pack_adoption (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization(id) ON DELETE restrict,
  pack_id text NOT NULL,
  pack_version text NOT NULL,
  item_id text NOT NULL,
  item_kind text NOT NULL,
  target_id uuid NOT NULL,
  -- Benimseme anındaki kaynak adresi (sonraki sürümde kaynak değişse de neye dayanıldığı görünür).
  source_url text NOT NULL,
  adopted_by text REFERENCES public.auth_user(id) ON DELETE restrict,
  adopted_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT country_pack_adoption_item_uq UNIQUE (tenant_id, pack_id, item_id),
  CONSTRAINT country_pack_adoption_pack_check CHECK (pack_id ~ '^[a-z]{2}(-[a-z0-9]{1,20})?$' AND pack_version ~ '^[0-9A-Za-z.+-]{1,40}$'),
  CONSTRAINT country_pack_adoption_item_check CHECK (item_id ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
  CONSTRAINT country_pack_adoption_kind_check CHECK (item_kind IN ('account', 'tax_rate')),
  CONSTRAINT country_pack_adoption_source_check CHECK (source_url ~ '^https://[^\s/@:]+/' AND length(source_url) <= 500)
);
--> statement-breakpoint
CREATE INDEX country_pack_adoption_tenant_idx ON public.country_pack_adoption (tenant_id);
--> statement-breakpoint

-- ============================================================== benimseme kaydı kuralları
CREATE FUNCTION app.country_pack_adoption_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_pack text;
  v_version text;
BEGIN
  SELECT o.country_pack_id, o.country_pack_version INTO v_pack, v_version
    FROM public.organization o WHERE o.id = NEW.tenant_id FOR SHARE;
  IF v_pack IS DISTINCT FROM NEW.pack_id OR v_version IS DISTINCT FROM NEW.pack_version THEN
    RAISE EXCEPTION 'country_pack_version_mismatch' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.item_kind = 'account' AND NOT EXISTS (SELECT 1 FROM public.account a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.target_id) THEN
    RAISE EXCEPTION 'country_pack_target_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.item_kind = 'tax_rate' AND NOT EXISTS (SELECT 1 FROM public.tax_rate r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.target_id) THEN
    RAISE EXCEPTION 'country_pack_target_invalid' USING ERRCODE = 'P0001';
  END IF;
  NEW.adopted_by := app.current_user_id();
  NEW.adopted_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER country_pack_adoption_before_insert BEFORE INSERT ON public.country_pack_adoption
FOR EACH ROW EXECUTE FUNCTION app.country_pack_adoption_before_insert();
--> statement-breakpoint
CREATE FUNCTION app.country_pack_adoption_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'country_pack_adoption_immutable' USING ERRCODE = 'P0001';
END
$$;
--> statement-breakpoint
CREATE TRIGGER country_pack_adoption_no_change BEFORE UPDATE OR DELETE ON public.country_pack_adoption
FOR EACH ROW EXECUTE FUNCTION app.country_pack_adoption_immutable();
--> statement-breakpoint
CREATE TRIGGER country_pack_adoption_no_truncate BEFORE TRUNCATE ON public.country_pack_adoption
FOR EACH STATEMENT EXECUTE FUNCTION app.country_pack_adoption_immutable();
--> statement-breakpoint

-- ============================================================== paket sürümünü kabul (K132 kancasının tek yazma yolu)
-- Paketin ve sürümün varlığı, ülke uyumu ve "yalnız en yeni sürüm" kuralı API'dedir (içerik kodda); veritabanı
-- yetkiyi, kiracıyı, biçimi ve iyimser denetimi zorlar. Değişiklik varsa true döner.
CREATE FUNCTION app.set_country_pack(p_tenant uuid, p_pack text, p_version text, p_expected_version text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_pack text;
  v_version text;
BEGIN
  IF app.current_user_id() IS NULL OR p_tenant IS DISTINCT FROM app.current_tenant_id()
     OR app.member_role(p_tenant) IS DISTINCT FROM 'owner' AND app.member_role(p_tenant) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'country_pack_forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF p_pack IS NULL OR p_version IS NULL THEN
    RAISE EXCEPTION 'invalid_country_pack' USING ERRCODE = 'P0001';
  END IF;
  SELECT o.country_pack_id, o.country_pack_version INTO v_pack, v_version FROM public.organization o WHERE o.id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'country_pack_forbidden' USING ERRCODE = 'P0001';
  END IF;
  -- İyimser denetim önce: istemcinin gördüğü sürüm şu anki sürüm değilse (aynı hedefe olsa da) çakışma.
  IF v_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'country_pack_conflict' USING ERRCODE = 'P0001';
  END IF;
  IF v_pack IS NOT DISTINCT FROM p_pack AND v_version IS NOT DISTINCT FROM p_version THEN
    RETURN false;
  END IF;
  UPDATE public.organization SET country_pack_id = p_pack, country_pack_version = p_version, updated_at = now() WHERE id = p_tenant;
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.set_country_pack(uuid, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.set_country_pack(uuid, text, text, text) TO accrora_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.country_pack_adoption_before_insert() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.country_pack_adoption_immutable() FROM PUBLIC;
--> statement-breakpoint

-- ============================================================== yetkiler ve satır güvenliği
GRANT SELECT, INSERT ON public.country_pack_adoption TO accrora_app;
--> statement-breakpoint
ALTER TABLE public.country_pack_adoption ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY country_pack_adoption_select ON public.country_pack_adoption FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY country_pack_adoption_insert ON public.country_pack_adoption FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
