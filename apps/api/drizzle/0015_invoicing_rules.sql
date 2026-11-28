-- M4: fatura ve borç kuralları (0014'teki tablolar için). 0000–0014 değiştirilmez.
--
-- Satış faturası, alacak dekontu, tedarikçi faturası (invoice) ve tahsilat/ödeme (payment) birer yevmiye
-- kaydına bağlıdır. Muhasebe etkisi yalnız o kayıttadır; kesinleştirme, onay (dört göz), dönem kilidi ve ters
-- kayıt mevcut defter motorundan geçer (K38: ikinci yol yok). Burada eklenen:
--   * belge-kayıt uyuşması (satırlar faturadan birebir; işlem sonunda),
--   * kesinleşince donma (tablo sahibine karşı da), numaranın yalnız kesinleştirmede boşluksuz verilmesi,
--   * açık bakiyeyi aşan tahsilat/ödeme/dekontun reddi (kesinleştirmede, fatura satırı kilitlenerek),
--   * bağlı kaydın genel yevmiyeden ters çevrilememesi, kaynak bağının sökülememesi,
--   * iptalin kesinliği (iptalin tersi yok), RLS ve yetkiler.
-- Kilit sırası her yolda aynıdır: önce kiracının ledger_settings satırı (kesinleştirme), sonra fatura satırı.

-- ============================================================== yardımcılar
CREATE FUNCTION app.invoice_source_type(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_kind WHEN 'sales' THEN 'sales_invoice' WHEN 'credit_note' THEN 'credit_note' WHEN 'bill' THEN 'bill' END $$;
--> statement-breakpoint
CREATE FUNCTION app.payment_source_type(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_kind WHEN 'receipt' THEN 'customer_receipt' WHEN 'payment' THEN 'supplier_payment' END $$;
--> statement-breakpoint
-- Faturaya bağlı kayıtların kaynak türleri (bu türle bağsız kayıt kesinleşemez).
CREATE FUNCTION app.is_invoicing_source(p_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(p_type IN ('sales_invoice', 'credit_note', 'bill', 'customer_receipt', 'supplier_payment'), false) $$;
--> statement-breakpoint

-- Faturaya uygulanmış tutar: kesinleşmiş ve iptali kesinleşmemiş tahsilat/ödeme + alacak dekontları.
-- İptali onay bekleyen kayıt hâlâ uygulanmış sayılır (tutucu).
CREATE FUNCTION app.invoice_applied_minor(p_tenant uuid, p_invoice uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce((
    SELECT sum(p.amount_minor) FROM public.payment p
      JOIN public.journal_entry j ON j.tenant_id = p.tenant_id AND j.id = p.journal_entry_id AND j.status = 'posted'
     WHERE p.tenant_id = p_tenant AND p.invoice_id = p_invoice
       AND NOT EXISTS (SELECT 1 FROM public.document_void v JOIN public.journal_entry r ON r.tenant_id = v.tenant_id AND r.id = v.reversal_entry_id
                        WHERE v.tenant_id = p.tenant_id AND v.payment_id = p.id AND r.status = 'posted')), 0)
  + coalesce((
    SELECT sum(c.total_minor) FROM public.invoice c
      JOIN public.journal_entry j ON j.tenant_id = c.tenant_id AND j.id = c.journal_entry_id AND j.status = 'posted'
     WHERE c.tenant_id = p_tenant AND c.original_invoice_id = p_invoice AND c.kind = 'credit_note'
       AND NOT EXISTS (SELECT 1 FROM public.document_void v JOIN public.journal_entry r ON r.tenant_id = v.tenant_id AND r.id = v.reversal_entry_id
                        WHERE v.tenant_id = c.tenant_id AND v.invoice_id = c.id AND r.status = 'posted')), 0)
$$;
--> statement-breakpoint

-- Taslağı düzenleyen katkıda bulunan sayılır (dört göz, K35): bağlı kaydın contributors sütununa eklenir.
CREATE FUNCTION app.add_entry_contributor(p_tenant uuid, p_entry uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
BEGIN
  IF v_user IS NOT NULL THEN
    UPDATE public.journal_entry j SET contributors = array_append(j.contributors, v_user)
     WHERE j.tenant_id = p_tenant AND j.id = p_entry AND j.status = 'draft' AND NOT (v_user = ANY (j.contributors));
  END IF;
END
$$;
--> statement-breakpoint

-- ============================================================== faturalar
CREATE FUNCTION app.invoice_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
  v_ctl_type text; v_ctl_subtype text;
  v_contact_kind text;
  v_orig public.invoice%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Geçmiş korunur: fatura (taslak dahil) silinmez.
    RAISE EXCEPTION 'invoice_immutable' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT j.status INTO v_status FROM public.journal_entry j
     WHERE j.tenant_id = OLD.tenant_id AND j.id = OLD.journal_entry_id FOR SHARE;
    IF v_status IS DISTINCT FROM 'draft' THEN
      -- Tek istisna: kesinleştirme tetikleyicisinin (iç içe) numara ataması; başka hiçbir alan değişmez.
      IF pg_trigger_depth() > 1 AND v_status = 'posted' AND OLD.number IS NULL AND NEW.number IS NOT NULL
         AND OLD.kind IN ('sales', 'credit_note')
         AND (to_jsonb(NEW) - 'number' - 'updated_at') = (to_jsonb(OLD) - 'number' - 'updated_at') THEN
        NEW.updated_at := now();
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'invoice_immutable' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.kind <> OLD.kind
       OR NEW.journal_entry_id <> OLD.journal_entry_id OR NEW.currency <> OLD.currency
       OR NEW.original_invoice_id IS DISTINCT FROM OLD.original_invoice_id
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'invoice_identity_immutable' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.number IS NOT NULL THEN
      RAISE EXCEPTION 'invoice_number_at_issue' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF NEW.number IS NOT NULL THEN
      RAISE EXCEPTION 'invoice_number_at_issue' USING ERRCODE = 'P0001';
    END IF;
    -- Yeni fatura yalnız kendisi için açılmış taslak kayda bağlanır (K47 deseni).
    IF NOT EXISTS (
      SELECT 1 FROM public.journal_entry j
       WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND j.status = 'draft' AND j.entry_type = 'standard'
         AND j.source_type = app.invoice_source_type(NEW.kind) AND j.source_id = NEW.id::text
         AND j.entry_date = NEW.issue_date AND j.currency = NEW.currency
       FOR SHARE) THEN
      RAISE EXCEPTION 'invoice_entry_mismatch' USING ERRCODE = 'P0001';
    END IF;
    NEW.created_by := app.current_user_id();
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();

  -- Kontrol hesabı: satış ve dekont alacak (receivable), tedarikçi faturası borç (payable) hesabı.
  SELECT a.type, a.subtype INTO v_ctl_type, v_ctl_subtype FROM public.account a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.control_account_id;
  IF v_ctl_subtype IS NOT NULL AND NOT (
       (NEW.kind IN ('sales', 'credit_note') AND v_ctl_type = 'asset' AND v_ctl_subtype = 'receivable')
       OR (NEW.kind = 'bill' AND v_ctl_type = 'liability' AND v_ctl_subtype = 'payable')) THEN
    RAISE EXCEPTION 'invoice_control_account' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.kind INTO v_contact_kind FROM public.contact c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.contact_id;
  IF v_contact_kind IS NOT NULL AND NOT (
       v_contact_kind = 'both'
       OR (NEW.kind IN ('sales', 'credit_note') AND v_contact_kind = 'customer')
       OR (NEW.kind = 'bill' AND v_contact_kind = 'vendor')) THEN
    RAISE EXCEPTION 'document_contact_kind' USING ERRCODE = 'P0001';
  END IF;

  -- Alacak dekontu yalnız bir satış faturasına, aynı müşteri ve aynı kontrol hesabıyla bağlanır.
  IF NEW.kind = 'credit_note' THEN
    SELECT * INTO v_orig FROM public.invoice o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.original_invoice_id;
    IF NOT FOUND OR v_orig.kind <> 'sales' OR v_orig.contact_id <> NEW.contact_id OR v_orig.control_account_id <> NEW.control_account_id THEN
      RAISE EXCEPTION 'credit_note_original' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    PERFORM app.add_entry_contributor(NEW.tenant_id, NEW.journal_entry_id);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.invoice
FOR EACH ROW EXECUTE FUNCTION app.invoice_before_write();
--> statement-breakpoint

-- Satır yalnız taslak faturada eklenir/değişir/silinir; hesap türü fatura türüne uymalı.
CREATE FUNCTION app.invoice_line_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  v_invoice uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END;
  v_kind text;
  v_entry uuid;
  v_status text;
  v_type text; v_subtype text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id <> OLD.tenant_id OR NEW.invoice_id <> OLD.invoice_id OR NEW.id <> OLD.id) THEN
    RAISE EXCEPTION 'invoice_identity_immutable' USING ERRCODE = 'P0001';
  END IF;
  SELECT i.kind, i.journal_entry_id INTO v_kind, v_entry FROM public.invoice i WHERE i.tenant_id = v_tenant AND i.id = v_invoice;
  SELECT j.status INTO v_status FROM public.journal_entry j WHERE j.tenant_id = v_tenant AND j.id = v_entry FOR SHARE;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'invoice_immutable' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.add_entry_contributor(v_tenant, v_entry);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT a.type, a.subtype INTO v_type, v_subtype FROM public.account a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.account_id;
  IF v_type IS NOT NULL THEN
    IF NEW.is_tax THEN
      -- Vergi satırı (K57): kullanıcının seçtiği hesap; kasa/banka, alacak, borç, kredi kartı ve özkaynak olamaz.
      IF v_type = 'equity' OR v_subtype IN ('cash_bank', 'receivable', 'payable', 'credit_card') THEN
        RAISE EXCEPTION 'invoice_line_account' USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_kind IN ('sales', 'credit_note') THEN
      IF v_type <> 'income' THEN
        RAISE EXCEPTION 'invoice_line_account' USING ERRCODE = 'P0001';
      END IF;
    ELSIF NOT (v_type = 'expense' OR (v_type = 'asset' AND v_subtype IN ('fixed_asset', 'prepayment', 'other_asset'))) THEN
      RAISE EXCEPTION 'invoice_line_account' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_line_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_line
FOR EACH ROW EXECUTE FUNCTION app.invoice_line_before_write();
--> statement-breakpoint

-- ============================================================== tahsilat ve ödemeler
CREATE FUNCTION app.payment_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
  v_inv_kind text;
  v_type text; v_subtype text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    SELECT j.status INTO v_status FROM public.journal_entry j
     WHERE j.tenant_id = OLD.tenant_id AND j.id = OLD.journal_entry_id FOR SHARE;
    IF v_status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'payment_immutable' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.kind <> OLD.kind OR NEW.invoice_id <> OLD.invoice_id
       OR NEW.journal_entry_id <> OLD.journal_entry_id OR NEW.currency <> OLD.currency
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'payment_identity_immutable' USING ERRCODE = 'P0001';
    END IF;
    PERFORM app.add_entry_contributor(NEW.tenant_id, NEW.journal_entry_id);
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.journal_entry j
       WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND j.status = 'draft' AND j.entry_type = 'standard'
         AND j.source_type = app.payment_source_type(NEW.kind) AND j.source_id = NEW.id::text
         AND j.entry_date = NEW.pay_date AND j.currency = NEW.currency
       FOR SHARE) THEN
      RAISE EXCEPTION 'payment_entry_mismatch' USING ERRCODE = 'P0001';
    END IF;
    NEW.created_by := app.current_user_id();
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();

  -- Tahsilat yalnız satış faturasına, ödeme yalnız tedarikçi faturasına.
  SELECT i.kind INTO v_inv_kind FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id;
  IF v_inv_kind IS NOT NULL AND NOT ((NEW.kind = 'receipt' AND v_inv_kind = 'sales') OR (NEW.kind = 'payment' AND v_inv_kind = 'bill')) THEN
    RAISE EXCEPTION 'payment_invoice_kind' USING ERRCODE = 'P0001';
  END IF;
  SELECT a.type, a.subtype INTO v_type, v_subtype FROM public.account a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.cash_account_id;
  IF v_subtype IS NOT NULL AND NOT (v_subtype = 'cash_bank' OR (NEW.kind = 'payment' AND v_subtype = 'credit_card')) THEN
    RAISE EXCEPTION 'payment_account_type' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER payment_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.payment
FOR EACH ROW EXECUTE FUNCTION app.payment_before_write();
--> statement-breakpoint

-- ============================================================== iptal kaydı
-- İptal satırı yalnız eklenir; hedefin kesinleşmiş kaydının henüz kesinleşmemiş ters kaydına bağlanır.
-- Burada kilit alınmaz (kilit sırası): kesin denetim ters kaydın kesinleştirilmesindedir.
CREATE FUNCTION app.document_void_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_target_entry uuid;
  v_target_status text;
  v_rev public.journal_entry%ROWTYPE;
BEGIN
  IF NEW.invoice_id IS NOT NULL THEN
    SELECT i.journal_entry_id INTO v_target_entry FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id;
  ELSE
    SELECT p.journal_entry_id INTO v_target_entry FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.payment_id;
  END IF;
  SELECT j.status INTO v_target_status FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = v_target_entry;
  SELECT * INTO v_rev FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.reversal_entry_id;
  IF v_target_status IS DISTINCT FROM 'posted' OR NOT FOUND OR v_rev.entry_type <> 'reversal'
     OR v_rev.reversal_of IS DISTINCT FROM v_target_entry OR v_rev.status = 'posted' THEN
    RAISE EXCEPTION 'void_mismatch' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.invoice_id IS NOT NULL AND app.invoice_applied_minor(NEW.tenant_id, NEW.invoice_id) > 0 THEN
    RAISE EXCEPTION 'invoice_has_payments' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_by := app.current_user_id();
  NEW.created_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER document_void_before_insert BEFORE INSERT ON public.document_void
FOR EACH ROW EXECUTE FUNCTION app.document_void_before_insert();
--> statement-breakpoint
CREATE TRIGGER document_void_no_update_delete BEFORE UPDATE OR DELETE ON public.document_void
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER document_void_no_truncate BEFORE TRUNCATE ON public.document_void
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER invoice_no_truncate BEFORE TRUNCATE ON public.invoice
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER invoice_line_no_truncate BEFORE TRUNCATE ON public.invoice_line
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER payment_no_truncate BEFORE TRUNCATE ON public.payment
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint

-- ============================================================== kayıt tetikleyicileri
-- Faturaya/ödemeye/iptale bağlı kaydın kaynak bağlantısı değişmez (K47'nin M4 tarafı).
CREATE FUNCTION app.journal_entry_invoicing_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF (NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.source_id IS DISTINCT FROM OLD.source_id)
     AND (EXISTS (SELECT 1 FROM public.invoice i WHERE i.tenant_id = OLD.tenant_id AND i.journal_entry_id = OLD.id)
          OR EXISTS (SELECT 1 FROM public.payment p WHERE p.tenant_id = OLD.tenant_id AND p.journal_entry_id = OLD.id)
          OR EXISTS (SELECT 1 FROM public.document_void v WHERE v.tenant_id = OLD.tenant_id AND v.reversal_entry_id = OLD.id)) THEN
    RAISE EXCEPTION 'document_link_immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_invoicing_link BEFORE UPDATE ON public.journal_entry
FOR EACH ROW EXECUTE FUNCTION app.journal_entry_invoicing_link();
--> statement-breakpoint

-- Kesinleştirme anında (kiracının ledger_settings satırı bu işlemde kilitli): numara, açık bakiye, iptal kuralları.
CREATE FUNCTION app.journal_entry_invoicing_posted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv public.invoice%ROWTYPE;
  v_orig public.invoice%ROWTYPE;
  v_pay public.payment%ROWTYPE;
  v_original public.journal_entry%ROWTYPE;
  v_target_invoice uuid;
  v_target_payment uuid;
  v_number bigint;
  v_status text;
BEGIN
  IF OLD.status = 'posted' OR NEW.status <> 'posted' THEN
    RETURN NULL;
  END IF;

  IF NEW.entry_type = 'reversal' THEN
    SELECT * INTO v_original FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.reversal_of;
    SELECT i.id INTO v_target_invoice FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.journal_entry_id = v_original.id;
    SELECT p.id INTO v_target_payment FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.journal_entry_id = v_original.id;
    IF v_target_invoice IS NOT NULL OR v_target_payment IS NOT NULL THEN
      -- Bağlı kayıt yalnız belge yolunun iptaliyle ters çevrilir: iptal satırı bu ters kayda bağlı olmalı.
      IF NOT EXISTS (SELECT 1 FROM public.document_void v WHERE v.tenant_id = NEW.tenant_id AND v.reversal_entry_id = NEW.id
                      AND v.invoice_id IS NOT DISTINCT FROM v_target_invoice AND v.payment_id IS NOT DISTINCT FROM v_target_payment) THEN
        RAISE EXCEPTION 'linked_entry_reverse_forbidden' USING ERRCODE = 'P0001';
      END IF;
      IF v_target_invoice IS NOT NULL THEN
        PERFORM 1 FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = v_target_invoice FOR UPDATE;
        IF app.invoice_applied_minor(NEW.tenant_id, v_target_invoice) > 0 THEN
          RAISE EXCEPTION 'invoice_has_payments' USING ERRCODE = 'P0001';
        END IF;
      END IF;
    ELSIF v_original.entry_type = 'reversal' AND (
          EXISTS (SELECT 1 FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.journal_entry_id = v_original.reversal_of)
          OR EXISTS (SELECT 1 FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.journal_entry_id = v_original.reversal_of)) THEN
      -- İptal kesindir: iptalin tersi alınamaz (K46'nın M4 tarafı).
      RAISE EXCEPTION 'document_void_final' USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;

  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.journal_entry_id = NEW.id FOR UPDATE;
  IF FOUND THEN
    IF v_inv.kind = 'sales' THEN
      UPDATE public.ledger_settings s SET next_invoice_number = s.next_invoice_number + 1
       WHERE s.tenant_id = NEW.tenant_id RETURNING s.next_invoice_number - 1 INTO v_number;
      UPDATE public.invoice i SET number = v_number WHERE i.tenant_id = NEW.tenant_id AND i.id = v_inv.id;
    ELSIF v_inv.kind = 'credit_note' THEN
      SELECT * INTO v_orig FROM public.invoice o WHERE o.tenant_id = NEW.tenant_id AND o.id = v_inv.original_invoice_id FOR UPDATE;
      SELECT j.status INTO v_status FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = v_orig.journal_entry_id;
      IF v_status IS DISTINCT FROM 'posted' OR EXISTS (SELECT 1 FROM public.document_void v WHERE v.tenant_id = NEW.tenant_id AND v.invoice_id = v_orig.id) THEN
        RAISE EXCEPTION 'invoice_not_open' USING ERRCODE = 'P0001';
      END IF;
      IF v_inv.issue_date < v_orig.issue_date THEN
        RAISE EXCEPTION 'dated_before_invoice' USING ERRCODE = 'P0001';
      END IF;
      -- Bu dekont artık kesinleşmiş sayılır: uygulanan toplam fatura tutarını aşamaz (K56).
      IF app.invoice_applied_minor(NEW.tenant_id, v_orig.id) > v_orig.total_minor THEN
        RAISE EXCEPTION 'credit_exceeds_open_balance' USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.ledger_settings s SET next_credit_note_number = s.next_credit_note_number + 1
       WHERE s.tenant_id = NEW.tenant_id RETURNING s.next_credit_note_number - 1 INTO v_number;
      UPDATE public.invoice i SET number = v_number WHERE i.tenant_id = NEW.tenant_id AND i.id = v_inv.id;
    END IF;
    RETURN NULL;
  END IF;

  SELECT * INTO v_pay FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.journal_entry_id = NEW.id;
  IF FOUND THEN
    SELECT * INTO v_orig FROM public.invoice o WHERE o.tenant_id = NEW.tenant_id AND o.id = v_pay.invoice_id FOR UPDATE;
    SELECT j.status INTO v_status FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = v_orig.journal_entry_id;
    IF v_status IS DISTINCT FROM 'posted' OR EXISTS (SELECT 1 FROM public.document_void v WHERE v.tenant_id = NEW.tenant_id AND v.invoice_id = v_orig.id) THEN
      RAISE EXCEPTION 'invoice_not_open' USING ERRCODE = 'P0001';
    END IF;
    IF v_pay.pay_date < v_orig.issue_date THEN
      RAISE EXCEPTION 'dated_before_invoice' USING ERRCODE = 'P0001';
    END IF;
    IF app.invoice_applied_minor(NEW.tenant_id, v_orig.id) > v_orig.total_minor THEN
      RAISE EXCEPTION 'payment_exceeds_open_balance' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_invoicing_posted AFTER UPDATE ON public.journal_entry
FOR EACH ROW EXECUTE FUNCTION app.journal_entry_invoicing_posted();
--> statement-breakpoint

-- İşlem sonunda: kesinleşen fatura/ödeme kaydının satırları belgeyle birebir aynı olmalı (A13, K38).
CREATE FUNCTION app.check_invoicing_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv public.invoice%ROWTYPE;
  v_pay public.payment%ROWTYPE;
  v_control uuid;
  v_lines numeric;
BEGIN
  IF NEW.status <> 'posted' OR NEW.entry_type = 'reversal' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.journal_entry_id = NEW.id;
  IF FOUND THEN
    IF NEW.source_type IS DISTINCT FROM app.invoice_source_type(v_inv.kind) OR NEW.source_id IS DISTINCT FROM v_inv.id::text
       OR NEW.entry_date <> v_inv.issue_date OR NEW.currency <> v_inv.currency
       OR (v_inv.kind <> 'bill' AND v_inv.number IS NULL) THEN
      RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
    END IF;
    SELECT coalesce(sum(l.amount_minor), 0) INTO v_lines FROM public.invoice_line l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = v_inv.id;
    IF v_lines <> v_inv.total_minor OR NOT EXISTS (
         SELECT 1 FROM public.invoice_line l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = v_inv.id AND NOT l.is_tax) THEN
      RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
    END IF;
    -- Beklenen satırlar: satış → kontrol borç (toplam), her satır alacak; dekont ve tedarikçi faturası tersi.
    IF EXISTS (
      (SELECT x.account_id, x.amount, count(*) FROM (
         SELECT v_inv.control_account_id AS account_id, CASE WHEN v_inv.kind = 'sales' THEN v_inv.total_minor ELSE -v_inv.total_minor END AS amount
         UNION ALL
         SELECT l.account_id, CASE WHEN v_inv.kind = 'sales' THEN -l.amount_minor ELSE l.amount_minor END
           FROM public.invoice_line l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = v_inv.id) x GROUP BY 1, 2)
      EXCEPT
      (SELECT l.account_id, l.amount_minor, count(*) FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id GROUP BY 1, 2)
    ) OR EXISTS (
      (SELECT l.account_id, l.amount_minor, count(*) FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id GROUP BY 1, 2)
      EXCEPT
      (SELECT x.account_id, x.amount, count(*) FROM (
         SELECT v_inv.control_account_id AS account_id, CASE WHEN v_inv.kind = 'sales' THEN v_inv.total_minor ELSE -v_inv.total_minor END AS amount
         UNION ALL
         SELECT l.account_id, CASE WHEN v_inv.kind = 'sales' THEN -l.amount_minor ELSE l.amount_minor END
           FROM public.invoice_line l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = v_inv.id) x GROUP BY 1, 2)
    ) THEN
      RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;

  SELECT * INTO v_pay FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.journal_entry_id = NEW.id;
  IF FOUND THEN
    SELECT i.control_account_id INTO v_control FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = v_pay.invoice_id;
    IF NEW.source_type IS DISTINCT FROM app.payment_source_type(v_pay.kind) OR NEW.source_id IS DISTINCT FROM v_pay.id::text
       OR NEW.entry_date <> v_pay.pay_date OR NEW.currency <> v_pay.currency
       OR (SELECT count(*) FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id) <> 2
       OR NOT EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id
                       AND l.account_id = CASE WHEN v_pay.kind = 'receipt' THEN v_pay.cash_account_id ELSE v_control END
                       AND l.amount_minor = v_pay.amount_minor)
       OR NOT EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id
                       AND l.account_id = CASE WHEN v_pay.kind = 'receipt' THEN v_control ELSE v_pay.cash_account_id END
                       AND l.amount_minor = -v_pay.amount_minor) THEN
      RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;

  -- Bu türden kaynak bağı olan ama faturaya/ödemeye ait olmayan kayıt kesinleşemez (sahte kaynak).
  IF app.is_invoicing_source(NEW.source_type) THEN
    RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entry_invoicing_match AFTER UPDATE ON public.journal_entry
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_invoicing_entry();
--> statement-breakpoint

-- ============================================================== ekler: belge veya tedarikçi faturası
CREATE OR REPLACE FUNCTION app.attachment_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_count integer;
  v_bytes bigint;
  v_kind text;
BEGIN
  -- Sahip satırı kilitlenir: eşzamanlı yüklemeler sınırı birlikte aşamaz (K48).
  IF NEW.document_id IS NOT NULL THEN
    PERFORM 1 FROM public.ledger_document d WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.document_id FOR UPDATE;
    SELECT count(*), coalesce(sum(a.size_bytes), 0) INTO v_count, v_bytes
      FROM public.attachment a WHERE a.tenant_id = NEW.tenant_id AND a.document_id = NEW.document_id;
  ELSE
    SELECT i.kind INTO v_kind FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id FOR UPDATE;
    IF v_kind IS DISTINCT FROM 'bill' THEN
      RAISE EXCEPTION 'attachment_invoice_kind' USING ERRCODE = 'P0001';
    END IF;
    SELECT count(*), coalesce(sum(a.size_bytes), 0) INTO v_count, v_bytes
      FROM public.attachment a WHERE a.tenant_id = NEW.tenant_id AND a.invoice_id = NEW.invoice_id;
  END IF;
  IF v_count >= 20 OR v_bytes + NEW.size_bytes > 52428800 THEN
    RAISE EXCEPTION 'attachment_limit' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_by := app.current_user_id();
  NEW.created_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- ============================================================== yetkiler
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
-- Numara, toplam dışı kimlik alanları ve kayıt bağı uygulamaya kapalı; numarayı yalnız kesinleştirme tetikleyicisi yazar.
GRANT SELECT, INSERT,
  UPDATE (contact_id, issue_date, due_date, supplier_reference, terms, notes, control_account_id, total_minor)
  ON public.invoice TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE,
  UPDATE (line_no, description, account_id, quantity, unit_price_minor, amount_minor, is_tax)
  ON public.invoice_line TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (pay_date, amount_minor, cash_account_id, reference, description) ON public.payment TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.document_void TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (legal_name, address, tax_id, email, phone, footer) ON public.invoice_profile TO accrora_app;
--> statement-breakpoint

-- ============================================================== RLS
ALTER TABLE public.invoice ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.invoice_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.payment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.document_void ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.invoice_profile ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoice_select ON public.invoice FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_insert ON public.invoice FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_update ON public.invoice FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_line_select ON public.invoice_line FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_line_insert ON public.invoice_line FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_line_update ON public.invoice_line FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_line_delete ON public.invoice_line FOR DELETE TO accrora_app USING (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY payment_select ON public.payment FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY payment_insert ON public.payment FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY payment_update ON public.payment FOR UPDATE TO accrora_app
USING (app.ledger_writer(tenant_id)) WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY document_void_select ON public.document_void FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY document_void_insert ON public.document_void FOR INSERT TO accrora_app WITH CHECK (app.ledger_writer(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_profile_select ON public.invoice_profile FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY invoice_profile_insert ON public.invoice_profile FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY invoice_profile_update ON public.invoice_profile FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
