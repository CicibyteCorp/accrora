-- M3 bağımsız doğrulama düzeltmeleri. 0000–0009 değiştirilmez; aşağıdaki tanımlar öncekilerin üzerine yazar.
--
-- 1) Belgenin iptali (belge kaydının ters kaydı) kesindir: onun ters kaydı kesinleşemez.
-- 2) Yeni belge yalnız kendisi için açılmış taslak kayda bağlanır (kesinleşmiş kayda sahte belge eklenemez).
-- 3) Belge-kayıt uyuşma denetimi kaynak alanından değil belge bağından yapılır; belgeye bağlı kaydın
--    kaynak alanları değiştirilemez.
-- 4) Belge başına en çok 20 ek ve toplam 50 MiB.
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
  -- Belgeye bağlı kaydın kaynak bağlantısı (belge türü ve kimliği) hiç değişmez.
  IF (NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.source_id IS DISTINCT FROM OLD.source_id)
     AND EXISTS (SELECT 1 FROM public.ledger_document d WHERE d.tenant_id = OLD.tenant_id AND d.journal_entry_id = OLD.id) THEN
    RAISE EXCEPTION 'document_link_immutable' USING ERRCODE = 'P0001';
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
      -- Bir belgenin iptali (belge kaydının ters kaydı) kesindir: onun tersi alınamaz.
      IF v_original.entry_type = 'reversal' AND EXISTS (
        SELECT 1 FROM public.ledger_document d WHERE d.tenant_id = NEW.tenant_id AND d.journal_entry_id = v_original.reversal_of) THEN
        RAISE EXCEPTION 'document_void_final' USING ERRCODE = 'P0001';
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
CREATE OR REPLACE FUNCTION app.ledger_document_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
  v_cat_type text; v_cat_subtype text;
  v_pay_type text; v_pay_subtype text;
  v_contact_kind text;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT j.status INTO v_status FROM public.journal_entry j
     WHERE j.tenant_id = OLD.tenant_id AND j.id = OLD.journal_entry_id FOR SHARE;
    IF v_status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'document_immutable' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.kind <> OLD.kind
       OR NEW.journal_entry_id <> OLD.journal_entry_id OR NEW.currency <> OLD.currency
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
       OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'document_identity_immutable' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    -- Yeni belge yalnız kendisi için açılmış taslak bir kayda bağlanır: kaynak türü ve kimliği,
    -- tarih ve para birimi birebir aynı olmalı (kesinleşmiş kayda sonradan belge eklenemez).
    IF NOT EXISTS (
      SELECT 1 FROM public.journal_entry j
       WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND j.status = 'draft'
         AND j.source_type = NEW.kind AND j.source_id = NEW.id::text
         AND j.entry_date = NEW.doc_date AND j.currency = NEW.currency
       FOR SHARE) THEN
      RAISE EXCEPTION 'document_entry_mismatch' USING ERRCODE = 'P0001';
    END IF;
    NEW.created_by := app.current_user_id();
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();

  SELECT a.type, a.subtype INTO v_cat_type, v_cat_subtype FROM public.account a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.category_account_id;
  SELECT a.type, a.subtype INTO v_pay_type, v_pay_subtype FROM public.account a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.payment_account_id;
  IF v_cat_type IS NOT NULL AND v_pay_type IS NOT NULL THEN
    IF NEW.kind = 'expense' AND NOT (
         (v_cat_type = 'expense' OR (v_cat_type = 'asset' AND v_cat_subtype IN ('fixed_asset', 'prepayment')))
         AND (v_pay_subtype IN ('cash_bank', 'credit_card'))) THEN
      RAISE EXCEPTION 'document_account_type' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.kind = 'income' AND NOT (v_cat_type = 'income' AND v_pay_subtype = 'cash_bank') THEN
      RAISE EXCEPTION 'document_account_type' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NEW.contact_id IS NOT NULL THEN
    SELECT c.kind INTO v_contact_kind FROM public.contact c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.contact_id;
    IF v_contact_kind IS NOT NULL AND NOT (
         v_contact_kind = 'both'
         OR (NEW.kind = 'expense' AND v_contact_kind = 'vendor')
         OR (NEW.kind = 'income' AND v_contact_kind = 'customer')) THEN
      RAISE EXCEPTION 'document_contact_kind' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.check_document_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_doc public.ledger_document%ROWTYPE;
  v_debit uuid;
  v_credit uuid;
BEGIN
  -- Ters kayıt belgenin kaynak bağlantısını taşır ama belgeye ait değildir; aynalığı defter motoru zorlar.
  IF NEW.status <> 'posted' OR NEW.entry_type = 'reversal' THEN
    RETURN NULL;
  END IF;
  -- Denetim kaynak alanından değil belge bağından yapılır: bağlı belge varsa her zaman denetlenir.
  SELECT * INTO v_doc FROM public.ledger_document d WHERE d.tenant_id = NEW.tenant_id AND d.journal_entry_id = NEW.id;
  IF NOT FOUND THEN
    IF NEW.source_type IN ('expense', 'income') THEN
      RAISE EXCEPTION 'document_mismatch' USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.source_type IS NULL OR v_doc.kind <> NEW.source_type OR v_doc.id::text <> NEW.source_id
     OR v_doc.doc_date <> NEW.entry_date OR v_doc.currency <> NEW.currency THEN
    RAISE EXCEPTION 'document_mismatch' USING ERRCODE = 'P0001';
  END IF;
  IF v_doc.kind = 'expense' THEN
    v_debit := v_doc.category_account_id; v_credit := v_doc.payment_account_id;
  ELSE
    v_debit := v_doc.payment_account_id; v_credit := v_doc.category_account_id;
  END IF;
  IF (SELECT count(*) FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id) <> 2
     OR NOT EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id
                     AND l.account_id = v_debit AND l.amount_minor = v_doc.amount_minor)
     OR NOT EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id
                     AND l.account_id = v_credit AND l.amount_minor = -v_doc.amount_minor) THEN
    RAISE EXCEPTION 'document_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.attachment_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_count integer;
  v_bytes bigint;
BEGIN
  -- Belge satırı kilitlenir: eşzamanlı yüklemeler sınırı birlikte aşamaz.
  PERFORM 1 FROM public.ledger_document d WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.document_id FOR UPDATE;
  SELECT count(*), coalesce(sum(a.size_bytes), 0) INTO v_count, v_bytes
    FROM public.attachment a WHERE a.tenant_id = NEW.tenant_id AND a.document_id = NEW.document_id;
  IF v_count >= 20 OR v_bytes + NEW.size_bytes > 52428800 THEN
    RAISE EXCEPTION 'attachment_limit' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_by := app.current_user_id();
  NEW.created_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
