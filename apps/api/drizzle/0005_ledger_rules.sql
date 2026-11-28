-- M2: defter kuralları veritabanında (ACCOUNTING_RULES.md A1, A2, A5–A13) ve M1'den devreden iki düzeltme.
-- 0000–0004 değiştirilmez; buradaki CREATE OR REPLACE / DROP POLICY tanımları önceki migrasyonların üzerine yazar.
--
-- Hata adları (RAISE … USING ERRCODE 'P0001') API'de durum koduna çevrilir (apps/api/src/app.ts).

-- ============================================================== M1'den devreden
-- (a) Son sahip koruması daha sıkı yalıtımda da: tetikleyici organizasyon satırını günceller.
--     READ COMMITTED'da ikinci işlem satır kilidinde bekler, sayımı yeni anlık görüntüyle yapar ve
--     `last_owner` ile reddedilir; REPEATABLE READ / SERIALIZABLE'da aynı satırı güncellemeye
--     çalıştığı için serileştirme hatası (40001) alır. Danışma kilidi (0003) artık gerekmez.
CREATE OR REPLACE FUNCTION app.ensure_owner_remains() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.role = 'owner' THEN
    UPDATE public.organization o SET updated_at = now() WHERE o.id = OLD.tenant_id;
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

-- Aynı yöntem faturalama hesabı için: kullanıcı satırı güncellenir; eşzamanlı ilk kurulumlar
-- READ COMMITTED'da sıraya girer, daha sıkı yalıtımda ikincisi serileştirme hatası alır.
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

  UPDATE public.auth_user u SET updated_at = now() WHERE u.id = v_user;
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

-- (b) Kiracı bağlamı varken yalnız o organizasyon görünür; bağlam yokken kullanıcının listesi.
DROP POLICY organization_select ON public.organization;
--> statement-breakpoint
CREATE POLICY organization_select ON public.organization FOR SELECT TO accrora_app
USING (
  app.member_role(id) IS NOT NULL
  AND (app.current_tenant_id() IS NULL OR id = app.current_tenant_id())
);
--> statement-breakpoint

-- ============================================================== para birimleri (A2)
-- packages/core ile aynı liste ve basamaklar; test iki listeyi karşılaştırır.
INSERT INTO public.currency (code, minor_units) VALUES
  ('EUR', 2), ('GBP', 2), ('JPY', 0), ('KWD', 3), ('TRY', 2), ('USD', 2);
--> statement-breakpoint

-- ============================================================== defter ayarları
INSERT INTO public.ledger_settings (tenant_id) SELECT o.id FROM public.organization o;
--> statement-breakpoint
CREATE FUNCTION app.organization_ledger_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO public.ledger_settings (tenant_id) VALUES (NEW.id);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER organization_ledger_settings AFTER INSERT ON public.organization
FOR EACH ROW EXECUTE FUNCTION app.organization_ledger_settings();
--> statement-breakpoint

-- A10: kilit tarihini öne almak "kilitleme", geri almak "yeniden açma"dır. Yeniden açma tek
-- kullanımlık bir gerekçe ister; iki işlem de veritabanınca denetim kaydına yazılır.
CREATE FUNCTION app.ledger_settings_before_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id THEN
    RAISE EXCEPTION 'ledger_settings_tenant_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.locked_through IS DISTINCT FROM OLD.locked_through THEN
    IF OLD.locked_through IS NOT NULL AND (NEW.locked_through IS NULL OR NEW.locked_through < OLD.locked_through) THEN
      IF NEW.lock_change_reason IS NULL OR btrim(NEW.lock_change_reason) = '' THEN
        RAISE EXCEPTION 'reopen_reason_required' USING ERRCODE = 'P0001';
      END IF;
      INSERT INTO public.audit_log (tenant_id, actor_user_id, action, target_type, target_id, metadata)
      VALUES (NEW.tenant_id, app.current_user_id(), 'period.reopened', 'ledger', NEW.tenant_id::text,
              jsonb_build_object('from', OLD.locked_through, 'to', NEW.locked_through, 'reason', btrim(NEW.lock_change_reason)));
    ELSE
      INSERT INTO public.audit_log (tenant_id, actor_user_id, action, target_type, target_id, metadata)
      VALUES (NEW.tenant_id, app.current_user_id(), 'period.locked', 'ledger', NEW.tenant_id::text,
              jsonb_build_object('from', OLD.locked_through, 'lockedThrough', NEW.locked_through));
    END IF;
  END IF;
  NEW.lock_change_reason := NULL;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_settings_before_update BEFORE UPDATE ON public.ledger_settings
FOR EACH ROW EXECUTE FUNCTION app.ledger_settings_before_update();
--> statement-breakpoint

-- ============================================================== hesaplar (A12)
CREATE FUNCTION app.account_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := app.current_user_id();
    NEW.created_at := now();
    NEW.updated_at := now();
    NEW.archived_at := CASE WHEN NEW.status = 'archived' THEN now() END;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = OLD.tenant_id AND l.account_id = OLD.id) THEN
      RAISE EXCEPTION 'account_has_history' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.tenant_id <> OLD.tenant_id OR NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'account_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.type <> OLD.type OR NEW.is_contra <> OLD.is_contra)
     AND EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = OLD.tenant_id AND l.account_id = OLD.id) THEN
    RAISE EXCEPTION 'account_type_locked' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status <> OLD.status THEN
    NEW.archived_at := CASE WHEN NEW.status = 'archived' THEN now() END;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER account_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.account
FOR EACH ROW EXECUTE FUNCTION app.account_before_write();
--> statement-breakpoint

-- ============================================================== yevmiye kaydı (A8, A10, A11, A13)
CREATE FUNCTION app.journal_entry_before_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'entry_must_start_as_draft' USING ERRCODE = 'P0001';
  END IF;
  -- Kim ve ne zaman: istemciden değil bağlamdan.
  NEW.created_by := app.current_user_id();
  NEW.created_at := now();
  NEW.updated_at := now();
  NEW.entry_number := NULL;
  NEW.submitted_by := NULL; NEW.submitted_at := NULL;
  NEW.approved_by := NULL;  NEW.approved_at := NULL;
  NEW.posted_by := NULL;    NEW.posted_at := NULL;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_before_insert BEFORE INSERT ON public.journal_entry
FOR EACH ROW EXECUTE FUNCTION app.journal_entry_before_insert();
--> statement-breakpoint

CREATE FUNCTION app.journal_entry_before_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
  v_role text := app.member_role(NEW.tenant_id);
  v_number bigint;
  v_locked date;
  v_require boolean;
  v_original public.journal_entry%ROWTYPE;
BEGIN
  -- A8: kesinleşmiş kayıt hiçbir rol için değişmez (tablo sahibi dahil).
  IF OLD.status = 'posted' THEN
    RAISE EXCEPTION 'posted_entry_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.currency <> OLD.currency
     OR NEW.entry_type <> OLD.entry_type OR NEW.reversal_of IS DISTINCT FROM OLD.reversal_of
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.entry_number IS DISTINCT FROM OLD.entry_number THEN
    RAISE EXCEPTION 'entry_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  -- Onaya gönderilmiş veya onaylanmış kaydın içeriği değişmez; yalnız durumu değişir.
  IF OLD.status <> 'draft' AND (NEW.entry_date <> OLD.entry_date OR NEW.description <> OLD.description
     OR NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.source_id IS DISTINCT FROM OLD.source_id) THEN
    RAISE EXCEPTION 'entry_not_editable' USING ERRCODE = 'P0001';
  END IF;
  NEW.updated_at := now();

  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'pending_approval' THEN
    NEW.submitted_by := v_user; NEW.submitted_at := now();
    RETURN NEW;
  END IF;

  IF OLD.status = 'pending_approval' AND NEW.status = 'approved' THEN
    IF v_role IS NULL OR v_role NOT IN ('owner', 'admin') THEN
      RAISE EXCEPTION 'approval_forbidden' USING ERRCODE = 'P0001';
    END IF;
    IF v_user IS NOT DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'approver_must_differ' USING ERRCODE = 'P0001';
    END IF;
    NEW.approved_by := v_user; NEW.approved_at := now();
    RETURN NEW;
  END IF;

  IF OLD.status IN ('pending_approval', 'approved') AND NEW.status = 'draft' THEN
    NEW.submitted_by := NULL; NEW.submitted_at := NULL;
    NEW.approved_by := NULL;  NEW.approved_at := NULL;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('draft', 'approved') AND NEW.status = 'posted' THEN
    -- Kiracının defter satırı kilitlenir: kayıt numarası, kilit tarihi ve onay ayarı aynı anda okunur.
    -- Eşzamanlı kilit değişikliği bu satırı tuttuğu için kesinleştirme onu bekler (A10).
    UPDATE public.ledger_settings s SET next_entry_number = s.next_entry_number + 1
     WHERE s.tenant_id = NEW.tenant_id
    RETURNING s.next_entry_number - 1, s.locked_through, s.require_approval INTO v_number, v_locked, v_require;
    IF v_number IS NULL THEN
      RAISE EXCEPTION 'ledger_not_initialized' USING ERRCODE = 'P0001';
    END IF;
    IF v_require AND OLD.status <> 'approved' THEN
      RAISE EXCEPTION 'approval_required' USING ERRCODE = 'P0001';
    END IF;
    IF v_locked IS NOT NULL AND NEW.entry_date <= v_locked THEN
      RAISE EXCEPTION 'period_locked' USING ERRCODE = 'P0001';
    END IF;

    -- A12: kullanılan hesaplar kilitlenir ve etkin olmalıdır (eşzamanlı arşivlemeyi bekler).
    PERFORM 1 FROM public.account a
     WHERE a.tenant_id = NEW.tenant_id
       AND a.id IN (SELECT l.account_id FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id)
     FOR SHARE;
    IF EXISTS (SELECT 1 FROM public.journal_line l JOIN public.account a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
                WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id AND a.status <> 'active') THEN
      RAISE EXCEPTION 'account_archived' USING ERRCODE = 'P0001';
    END IF;
    -- Dönem kârı hesaplanır, ona kayıt atılmaz (A14'ün veritabanı tarafı).
    IF EXISTS (SELECT 1 FROM public.journal_line l JOIN public.account a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
                WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id AND a.subtype = 'current_earnings') THEN
      RAISE EXCEPTION 'current_earnings_not_postable' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.entry_type = 'opening' AND EXISTS (
      SELECT 1 FROM public.journal_line l JOIN public.account a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
       WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id AND a.type NOT IN ('asset', 'liability', 'equity')) THEN
      RAISE EXCEPTION 'opening_balance_accounts' USING ERRCODE = 'P0001';
    END IF;

    -- Ters kayıt: kesinleşmiş bir kaydı, ondan önce olmayan bir tarihte, satır satır tersiyle kapatır.
    IF NEW.entry_type = 'reversal' THEN
      SELECT * INTO v_original FROM public.journal_entry j
       WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.reversal_of;
      IF v_original.status IS DISTINCT FROM 'posted' THEN
        RAISE EXCEPTION 'reversal_of_unposted' USING ERRCODE = 'P0001';
      END IF;
      IF NEW.entry_date < v_original.entry_date THEN
        RAISE EXCEPTION 'reversal_before_original' USING ERRCODE = 'P0001';
      END IF;
      IF EXISTS (
        (SELECT l.account_id, -l.amount_minor, count(*) FROM public.journal_line l
          WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = v_original.id GROUP BY 1, 2)
        EXCEPT
        (SELECT l.account_id, l.amount_minor, count(*) FROM public.journal_line l
          WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id GROUP BY 1, 2)
      ) OR EXISTS (
        (SELECT l.account_id, l.amount_minor, count(*) FROM public.journal_line l
          WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id GROUP BY 1, 2)
        EXCEPT
        (SELECT l.account_id, -l.amount_minor, count(*) FROM public.journal_line l
          WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = v_original.id GROUP BY 1, 2)
      ) THEN
        RAISE EXCEPTION 'reversal_mismatch' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    NEW.entry_number := v_number;
    NEW.posted_by := v_user;
    NEW.posted_at := now();
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'invalid_status_transition' USING ERRCODE = 'P0001';
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_before_update BEFORE UPDATE ON public.journal_entry
FOR EACH ROW EXECUTE FUNCTION app.journal_entry_before_update();
--> statement-breakpoint

CREATE FUNCTION app.journal_entry_before_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.status = 'posted' THEN
    RAISE EXCEPTION 'posted_entry_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'entry_not_editable' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_before_delete BEFORE DELETE ON public.journal_entry
FOR EACH ROW EXECUTE FUNCTION app.journal_entry_before_delete();
--> statement-breakpoint

-- ============================================================== satırlar (A8, A12)
-- Satır yalnız taslak kayıtta eklenir, değişir, silinir. Üst kayıt ve hesap paylaşımlı kilitlenir:
-- eşzamanlı kesinleştirme veya arşivleme bitene kadar beklenir, sonra son durum denetlenir.
CREATE FUNCTION app.journal_line_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  v_entry uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.entry_id ELSE NEW.entry_id END;
  v_status text;
  v_account_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id <> OLD.tenant_id OR NEW.entry_id <> OLD.entry_id OR NEW.currency <> OLD.currency) THEN
    RAISE EXCEPTION 'line_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  SELECT j.status INTO v_status FROM public.journal_entry j
   WHERE j.tenant_id = v_tenant AND j.id = v_entry FOR SHARE;
  IF FOUND THEN
    IF v_status = 'posted' THEN
      RAISE EXCEPTION 'posted_entry_immutable' USING ERRCODE = 'P0001';
    ELSIF v_status <> 'draft' THEN
      RAISE EXCEPTION 'entry_not_editable' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT a.status INTO v_account_status FROM public.account a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.account_id FOR SHARE;
  IF v_account_status = 'archived' THEN
    RAISE EXCEPTION 'account_archived' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_line_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.journal_line
FOR EACH ROW EXECUTE FUNCTION app.journal_line_before_write();
--> statement-breakpoint

-- ============================================================== denge (A5, A6, A7, A9)
-- İşlem sonunda (ertelenmiş kısıt tetikleyicisi) her kesinleşmiş kayıt için: en az iki satır ve
-- kiracı + para birimi bazında toplam tam sıfır. Kesinleştirme ve satırlar tek işlemdir; denge
-- tutmazsa işlemin tamamı geri alınır.
CREATE FUNCTION app.check_entry_balanced() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid;
  v_entry uuid;
  v_count integer;
BEGIN
  IF TG_TABLE_NAME = 'journal_entry' THEN
    v_tenant := NEW.tenant_id; v_entry := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_tenant := OLD.tenant_id; v_entry := OLD.entry_id;
  ELSE
    v_tenant := NEW.tenant_id; v_entry := NEW.entry_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.journal_entry j WHERE j.tenant_id = v_tenant AND j.id = v_entry AND j.status = 'posted') THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO v_count FROM public.journal_line l WHERE l.tenant_id = v_tenant AND l.entry_id = v_entry;
  IF v_count < 2 THEN
    RAISE EXCEPTION 'entry_too_few_lines' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.journal_line l WHERE l.tenant_id = v_tenant AND l.entry_id = v_entry
     GROUP BY l.tenant_id, l.currency HAVING sum(l.amount_minor) <> 0
  ) THEN
    RAISE EXCEPTION 'entry_unbalanced' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT OR UPDATE OR DELETE ON public.journal_line
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_entry_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entry_balanced AFTER INSERT OR UPDATE ON public.journal_entry
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_entry_balanced();
--> statement-breakpoint

-- Defter tabloları toptan boşaltılamaz (tablo sahibi dahil).
CREATE FUNCTION app.ledger_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'ledger_is_append_only' USING ERRCODE = 'P0001';
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_no_truncate BEFORE TRUNCATE ON public.journal_entry
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER journal_line_no_truncate BEFORE TRUNCATE ON public.journal_line
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER account_no_truncate BEFORE TRUNCATE ON public.account
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint

-- ============================================================== yetkiler
CREATE FUNCTION app.ledger_writer(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_tenant = app.current_tenant_id() AND app.member_role(p_tenant) IN ('owner', 'admin', 'accountant') $$;
--> statement-breakpoint
CREATE FUNCTION app.ledger_reader(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_tenant = app.current_tenant_id() AND app.member_role(p_tenant) IS NOT NULL $$;
--> statement-breakpoint
-- Şema düzeyindeki varsayılan yetkiler PUBLIC'in genel EXECUTE hakkını geri alamaz; açıkça geri alınır.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ledger_writer(uuid), app.ledger_reader(uuid) TO accrora_app;
--> statement-breakpoint

GRANT SELECT ON public.currency TO accrora_app;
--> statement-breakpoint
GRANT SELECT, UPDATE (require_approval, locked_through, lock_change_reason) ON public.ledger_settings TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE,
  UPDATE (code, name, type, subtype, is_contra, status, description) ON public.account TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE,
  UPDATE (entry_date, description, status, source_type, source_id) ON public.journal_entry TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE,
  UPDATE (line_no, account_id, amount_minor, description) ON public.journal_line TO accrora_app;
--> statement-breakpoint

-- ============================================================== RLS
ALTER TABLE public.currency ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ledger_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.account ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.journal_entry ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.journal_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Para birimleri herkese açık başvuru verisidir.
CREATE POLICY currency_select ON public.currency FOR SELECT TO accrora_app USING (true);
--> statement-breakpoint

CREATE POLICY ledger_settings_select ON public.ledger_settings FOR SELECT TO accrora_app
USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY ledger_settings_update ON public.ledger_settings FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint

CREATE POLICY account_select ON public.account FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY account_insert ON public.account FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY account_update ON public.account FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY account_delete ON public.account FOR DELETE TO accrora_app USING (app.ledger_writer(tenant_id));
--> statement-breakpoint

CREATE POLICY journal_entry_select ON public.journal_entry FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY journal_entry_insert ON public.journal_entry FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY journal_entry_update ON public.journal_entry FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY journal_entry_delete ON public.journal_entry FOR DELETE TO accrora_app USING (app.ledger_writer(tenant_id));
--> statement-breakpoint

CREATE POLICY journal_line_select ON public.journal_line FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY journal_line_insert ON public.journal_line FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY journal_line_update ON public.journal_line FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY journal_line_delete ON public.journal_line FOR DELETE TO accrora_app USING (app.ledger_writer(tenant_id));
