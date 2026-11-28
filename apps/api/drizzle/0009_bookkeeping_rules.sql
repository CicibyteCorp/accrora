-- M3: günlük defter tutma kuralları (0008'deki tablolar için). 0000–0008 değiştirilmez.
--
-- Belge (ledger_document) bir yevmiye kaydına bağlıdır. Muhasebe etkisi ve durum yalnız o kayıttadır:
-- kesinleştirme, onay (dört göz), dönem kilidi, ters kayıt mevcut defter motorundan geçer (ikinci yol yok).
-- Burada eklenen: belge-kayıt tutarlılığı, belgenin dondurulması, hesap/kişi uygunluğu, eklerin yalnız eklenmesi.

-- ============================================================== kişiler
CREATE FUNCTION app.contact_before_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := app.current_user_id();
    NEW.created_at := now();
  ELSIF NEW.tenant_id <> OLD.tenant_id OR NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'contact_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER contact_before_write BEFORE INSERT OR UPDATE ON public.contact
FOR EACH ROW EXECUTE FUNCTION app.contact_before_write();
--> statement-breakpoint

-- ============================================================== belgeler
-- Ekleme/güncellemede: hesap ve kişi belge türüne uymalı; kayıt taslak değilse belge değişmez.
CREATE FUNCTION app.ledger_document_before_write() RETURNS trigger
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
CREATE TRIGGER ledger_document_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.ledger_document
FOR EACH ROW EXECUTE FUNCTION app.ledger_document_before_write();
--> statement-breakpoint

-- Kesinleşen her gelir/gider kaydı (source_type 'expense' | 'income') bir belgeye bağlı olmalı ve
-- satırları belgeyle birebir aynı olmalı: gider → kategori borç, ödeme alacak; gelir → ödeme borç,
-- kategori alacak. İşlem sonunda denetlenir; uyuşmazsa işlemin tamamı geri alınır.
CREATE FUNCTION app.check_document_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_doc public.ledger_document%ROWTYPE;
  v_debit uuid;
  v_credit uuid;
BEGIN
  -- Ters kayıt belgenin kaynak bağlantısını taşır ama belgeye ait değildir; aynalığı defter motoru zorlar.
  IF NEW.status <> 'posted' OR NEW.entry_type = 'reversal' OR NEW.source_type IS NULL OR NEW.source_type NOT IN ('expense', 'income') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_doc FROM public.ledger_document d WHERE d.tenant_id = NEW.tenant_id AND d.journal_entry_id = NEW.id;
  IF NOT FOUND OR v_doc.kind <> NEW.source_type OR v_doc.id::text <> NEW.source_id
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
CREATE CONSTRAINT TRIGGER journal_entry_document_match AFTER UPDATE ON public.journal_entry
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_document_entry();
--> statement-breakpoint

-- ============================================================== ekler: yalnız eklenir
CREATE FUNCTION app.attachment_before_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  NEW.created_by := app.current_user_id();
  NEW.created_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER attachment_before_insert BEFORE INSERT ON public.attachment
FOR EACH ROW EXECUTE FUNCTION app.attachment_before_insert();
--> statement-breakpoint
CREATE TRIGGER attachment_no_update_delete BEFORE UPDATE OR DELETE ON public.attachment
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER attachment_no_truncate BEFORE TRUNCATE ON public.attachment
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint

-- ============================================================== yetkiler
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
-- Kişi silinmez (belgeler bağlı kalır); arşivlenir.
GRANT SELECT, INSERT, UPDATE (kind, name, email, tax_id, notes, status) ON public.contact TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE,
  UPDATE (doc_date, contact_id, description, reference, amount_minor, category_account_id, payment_account_id)
  ON public.ledger_document TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.attachment TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (fiscal_year_start_month) ON public.ledger_settings TO accrora_app;
--> statement-breakpoint

-- ============================================================== RLS
ALTER TABLE public.contact ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ledger_document ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.attachment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY contact_select ON public.contact FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY contact_insert ON public.contact FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY contact_update ON public.contact FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY ledger_document_select ON public.ledger_document FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY ledger_document_insert ON public.ledger_document FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY ledger_document_update ON public.ledger_document FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY ledger_document_delete ON public.ledger_document FOR DELETE TO accrora_app USING (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY attachment_select ON public.attachment FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY attachment_insert ON public.attachment FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
