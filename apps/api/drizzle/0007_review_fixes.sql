-- M2 inceleme düzeltmeleri (0006'daki sütun ve kısıtlarla birlikte). 0000–0006 değiştirilmez.
--
-- 1) Geçmişi olan hesapta alt tür değişmez (A8, A14): alt tür rapor sınıfını belirler.
-- 2) Dört göz: oluşturan, gönderen ve başlığı ya da satırları değiştiren hiç kimse onaylayamaz.
--    Katkıda bulunanlar `journal_entry.contributors` sütununda tetikleyicilerce tutulur (uygulama yazamaz).
-- 3) Ters kayıt arşivli hesaba yazabilir (K36); aynalık kesinleştirmede zorlanır. Normal kayıt arşivli hesaba yazamaz.

-- Mevcut kayıtlar: oluşturan ve gönderen katkıda bulunan sayılır.
UPDATE public.journal_entry j
   SET contributors = ARRAY(SELECT DISTINCT u FROM unnest(array_remove(ARRAY[j.created_by, j.submitted_by], NULL)) AS u)
 WHERE j.status <> 'posted';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.account_before_write() RETURNS trigger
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
  -- Alt tür rapor sınıfını belirler (ör. dönem kârı): geçmişi olan hesapta hiç değişmez.
  IF NEW.subtype <> OLD.subtype
     AND EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = OLD.tenant_id AND l.account_id = OLD.id) THEN
    RAISE EXCEPTION 'account_subtype_locked' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status <> OLD.status THEN
    NEW.archived_at := CASE WHEN NEW.status = 'archived' THEN now() END;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.journal_entry_before_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'entry_must_start_as_draft' USING ERRCODE = 'P0001';
  END IF;
  -- Kim ve ne zaman: istemciden değil bağlamdan.
  NEW.created_by := app.current_user_id();
  NEW.contributors := CASE WHEN NEW.created_by IS NULL THEN '{}'::text[] ELSE ARRAY[NEW.created_by] END;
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
CREATE OR REPLACE FUNCTION app.journal_entry_before_update() RETURNS trigger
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
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.entry_number IS DISTINCT FROM OLD.entry_number
     OR NOT (OLD.contributors <@ NEW.contributors) THEN
    RAISE EXCEPTION 'entry_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  -- Onaya gönderilmiş veya onaylanmış kaydın içeriği değişmez; yalnız durumu değişir.
  IF OLD.status <> 'draft' AND (NEW.entry_date <> OLD.entry_date OR NEW.description <> OLD.description
     OR NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.source_id IS DISTINCT FROM OLD.source_id) THEN
    RAISE EXCEPTION 'entry_not_editable' USING ERRCODE = 'P0001';
  END IF;
  NEW.updated_at := now();
  -- Başlığı değiştiren katkıda bulunan sayılır (dört göz).
  IF v_user IS NOT NULL AND (NEW.entry_date <> OLD.entry_date OR NEW.description <> OLD.description
     OR NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.source_id IS DISTINCT FROM OLD.source_id)
     AND NOT (v_user = ANY (NEW.contributors)) THEN
    NEW.contributors := array_append(NEW.contributors, v_user);
  END IF;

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
    -- Dört göz: oluşturan, gönderen ve içeriği değiştiren hiç kimse onaylayamaz.
    IF v_user IS NULL OR v_user IS NOT DISTINCT FROM OLD.created_by OR v_user IS NOT DISTINCT FROM OLD.submitted_by
       OR v_user = ANY (OLD.contributors) THEN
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
    -- Ters kayıt düzeltmedir: arşivli hesaba yazabilir; aşağıdaki ayna denetimi satırların
    -- orijinalin tam tersi olmasını kesinleştirme anında zorlar (K36).
    IF NEW.entry_type <> 'reversal' AND EXISTS (SELECT 1 FROM public.journal_line l JOIN public.account a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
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
CREATE OR REPLACE FUNCTION app.journal_line_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  v_entry uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.entry_id ELSE NEW.entry_id END;
  v_status text;
  v_type text;
  v_user text := app.current_user_id();
  v_account_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id <> OLD.tenant_id OR NEW.entry_id <> OLD.entry_id OR NEW.currency <> OLD.currency) THEN
    RAISE EXCEPTION 'line_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  SELECT j.status, j.entry_type INTO v_status, v_type FROM public.journal_entry j
   WHERE j.tenant_id = v_tenant AND j.id = v_entry FOR SHARE;
  IF FOUND THEN
    IF v_status = 'posted' THEN
      RAISE EXCEPTION 'posted_entry_immutable' USING ERRCODE = 'P0001';
    ELSIF v_status <> 'draft' THEN
      RAISE EXCEPTION 'entry_not_editable' USING ERRCODE = 'P0001';
    END IF;
    -- Satırı ekleyen, değiştiren veya silen katkıda bulunan sayılır (dört göz).
    UPDATE public.journal_entry j SET contributors = array_append(j.contributors, v_user)
     WHERE j.tenant_id = v_tenant AND j.id = v_entry AND v_user IS NOT NULL AND NOT (v_user = ANY (j.contributors));
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT a.status INTO v_account_status FROM public.account a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.account_id FOR SHARE;
  -- Arşivli hesap yalnız ters kayıt taslağında kullanılabilir; aynalık kesinleştirmede denetlenir.
  IF v_account_status = 'archived' AND v_type IS DISTINCT FROM 'reversal' THEN
    RAISE EXCEPTION 'account_archived' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
