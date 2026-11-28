ALTER TABLE "invoice" ADD COLUMN "seller_name" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "seller_address" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "seller_tax_id" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "seller_email" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "seller_phone" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "seller_footer" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "buyer_name" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "buyer_tax_id" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "buyer_email" text;
--> statement-breakpoint
-- M4 inceleme düzeltmeleri (2026-11-29). 0000–0015 değiştirilmez; aşağıdaki tanımlar öncekilerin üzerine yazar.
--  1) Kesimde satıcı ve alıcı bilgileri faturaya sabitlenir (A24); sonra tablo sahibine karşı da değişmez.
--     Geriye dönük veri taşıma yok: bu sütunlar eklendiğinde kesilmiş fatura bulunan bir ortam yoktu (hazırlıkta 0 fatura);
--     eski kesilmiş satırlarda sütunlar boş kalır ve API kesim anı bilgisi olmadığını bilir.
--  3) Faturaya, ödemeye, iptale veya M3 belgesine bağlı kaydın başlığı ve satırları yalnız belgeden üretilir (A25):
--     uygulamanın doğrudan yazması reddedilir (genel yevmiye dahil); satırları belge tetikleyicileri yazar.
--  4) Bağlı taslak kayıt silinemez (linked_entry_not_editable, 409; önce FK hatasıyla 500'dü).
--  5) Fatura iptali, faturaya uygulanan kayıtların ve iptallerinin en son tarihinden önce olamaz (A26).

-- Kaydın bir belgeye bağlı olup olmadığı (fatura, ödeme, iptal satırı, M3 belgesi).
CREATE FUNCTION app.entry_is_linked(p_tenant uuid, p_entry uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoice i WHERE i.tenant_id = p_tenant AND i.journal_entry_id = p_entry)
      OR EXISTS (SELECT 1 FROM public.payment p WHERE p.tenant_id = p_tenant AND p.journal_entry_id = p_entry)
      OR EXISTS (SELECT 1 FROM public.document_void v WHERE v.tenant_id = p_tenant AND v.reversal_entry_id = p_entry)
      OR EXISTS (SELECT 1 FROM public.ledger_document d WHERE d.tenant_id = p_tenant AND d.journal_entry_id = p_entry)
$$;
--> statement-breakpoint

-- Kesim: numara ve satıcı/alıcı bilgileri tek güncellemede (kesinleştirme tetikleyicisinden çağrılır).
CREATE FUNCTION app.issue_invoice(p_tenant uuid, p_invoice uuid, p_number bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  UPDATE public.invoice i SET number = p_number,
    seller_name = s.seller_name, seller_address = s.seller_address, seller_tax_id = s.seller_tax_id,
    seller_email = s.seller_email, seller_phone = s.seller_phone, seller_footer = s.seller_footer,
    buyer_name = s.buyer_name, buyer_tax_id = s.buyer_tax_id, buyer_email = s.buyer_email
  FROM (
    SELECT coalesce(nullif(btrim(p.legal_name), ''), nullif(btrim(o.legal_name), ''), o.display_name) AS seller_name,
           coalesce(p.address, '') AS seller_address, coalesce(p.tax_id, '') AS seller_tax_id, coalesce(p.email, '') AS seller_email,
           coalesce(p.phone, '') AS seller_phone, coalesce(p.footer, '') AS seller_footer,
           c.name AS buyer_name, coalesce(c.tax_id, '') AS buyer_tax_id, coalesce(c.email, '') AS buyer_email
      FROM public.invoice x
      JOIN public.organization o ON o.id = x.tenant_id
      LEFT JOIN public.invoice_profile p ON p.tenant_id = x.tenant_id
      JOIN public.contact c ON c.tenant_id = x.tenant_id AND c.id = x.contact_id
     WHERE x.tenant_id = p_tenant AND x.id = p_invoice) s
  WHERE i.tenant_id = p_tenant AND i.id = p_invoice;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.invoice_before_write() RETURNS trigger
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
         AND OLD.kind IN ('sales', 'credit_note') AND num_nonnulls(OLD.seller_name, OLD.seller_address, OLD.seller_tax_id,
           OLD.seller_email, OLD.seller_phone, OLD.seller_footer, OLD.buyer_name, OLD.buyer_tax_id, OLD.buyer_email) = 0
         AND (to_jsonb(NEW) - ARRAY['number', 'updated_at', 'seller_name', 'seller_address', 'seller_tax_id', 'seller_email',
              'seller_phone', 'seller_footer', 'buyer_name', 'buyer_tax_id', 'buyer_email'])
           = (to_jsonb(OLD) - ARRAY['number', 'updated_at', 'seller_name', 'seller_address', 'seller_tax_id', 'seller_email',
              'seller_phone', 'seller_footer', 'buyer_name', 'buyer_tax_id', 'buyer_email']) THEN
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
  -- Satıcı/alıcı bilgileri yalnız kesimde yazılır (A24): taslakta boş kalır.
  IF num_nonnulls(NEW.seller_name, NEW.seller_address, NEW.seller_tax_id, NEW.seller_email, NEW.seller_phone,
                  NEW.seller_footer, NEW.buyer_name, NEW.buyer_tax_id, NEW.buyer_email) > 0 THEN
    RAISE EXCEPTION 'invoice_snapshot_at_issue' USING ERRCODE = 'P0001';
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
CREATE OR REPLACE FUNCTION app.journal_entry_invoicing_posted() RETURNS trigger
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
        -- İptal, faturaya uygulanan kayıtlardan ve onların iptallerinden önce tarihlenemez (A26).
        IF NEW.entry_date < (
          SELECT max(j.entry_date) FROM public.journal_entry j
           WHERE j.tenant_id = NEW.tenant_id AND j.status = 'posted'
             AND ((j.source_type IN ('customer_receipt', 'supplier_payment')
                   AND j.source_id IN (SELECT p.id::text FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.invoice_id = v_target_invoice))
               OR (j.source_type = 'credit_note'
                   AND j.source_id IN (SELECT c.id::text FROM public.invoice c WHERE c.tenant_id = NEW.tenant_id AND c.original_invoice_id = v_target_invoice)))) THEN
          RAISE EXCEPTION 'void_before_applications' USING ERRCODE = 'P0001';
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
      PERFORM app.issue_invoice(NEW.tenant_id, v_inv.id, v_number);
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
      PERFORM app.issue_invoice(NEW.tenant_id, v_inv.id, v_number);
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

-- ============================================================== kayıt belgeden üretilir (A25)
-- Fatura kaydı: başlık (tarih, açıklama) ve satırlar faturadan. Yalnız taslakta çalışır.
CREATE FUNCTION app.sync_invoice_entry(p_tenant uuid, p_invoice uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv public.invoice%ROWTYPE;
  v_contact text;
  v_ref text;
  v_desc text;
BEGIN
  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = p_tenant AND i.id = p_invoice;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.journal_entry j WHERE j.tenant_id = p_tenant AND j.id = v_inv.journal_entry_id AND j.status = 'draft') THEN
    RETURN;
  END IF;
  SELECT c.name INTO v_contact FROM public.contact c WHERE c.tenant_id = p_tenant AND c.id = v_inv.contact_id;
  IF v_inv.kind = 'bill' THEN
    v_ref := v_inv.supplier_reference;
  ELSIF v_inv.kind = 'credit_note' THEN
    SELECT 'INV-' || lpad(o.number::text, 6, '0') INTO v_ref FROM public.invoice o WHERE o.tenant_id = p_tenant AND o.id = v_inv.original_invoice_id;
  END IF;
  v_desc := left(CASE v_inv.kind WHEN 'sales' THEN 'Sales invoice' WHEN 'credit_note' THEN 'Credit note' ELSE 'Supplier bill' END
                 || ' · ' || coalesce(v_contact, '') || coalesce(' · ' || v_ref, ''), 500);
  UPDATE public.journal_entry j SET entry_date = v_inv.issue_date, description = v_desc
   WHERE j.tenant_id = p_tenant AND j.id = v_inv.journal_entry_id AND (j.entry_date <> v_inv.issue_date OR j.description <> v_desc);
  DELETE FROM public.journal_line l WHERE l.tenant_id = p_tenant AND l.entry_id = v_inv.journal_entry_id;
  INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency, description)
  SELECT p_tenant, v_inv.journal_entry_id, x.n, x.account_id, x.amount, v_inv.currency, x.description FROM (
    SELECT 1 AS n, v_inv.control_account_id AS account_id,
           CASE WHEN v_inv.kind = 'sales' THEN v_inv.total_minor ELSE -v_inv.total_minor END AS amount, NULL::text AS description
    UNION ALL
    SELECT 1 + l.line_no, l.account_id, CASE WHEN v_inv.kind = 'sales' THEN -l.amount_minor ELSE l.amount_minor END, nullif(l.description, '')
      FROM public.invoice_line l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice) x;
END
$$;
--> statement-breakpoint
CREATE FUNCTION app.invoice_after_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM app.sync_invoice_entry(NEW.tenant_id, NEW.id);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_after_write AFTER INSERT OR UPDATE ON public.invoice
FOR EACH ROW EXECUTE FUNCTION app.invoice_after_write();
--> statement-breakpoint
-- Satır değişikliği deyim başına bir kez kaydı yeniden üretir (200 satırlık ekleme tek yeniden üretim).
CREATE FUNCTION app.invoice_lines_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT DISTINCT tenant_id, invoice_id FROM changed LOOP
    PERFORM app.sync_invoice_entry(r.tenant_id, r.invoice_id);
  END LOOP;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_inserted AFTER INSERT ON public.invoice_line
REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.invoice_lines_changed();
--> statement-breakpoint
CREATE TRIGGER invoice_lines_updated AFTER UPDATE ON public.invoice_line
REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.invoice_lines_changed();
--> statement-breakpoint
CREATE TRIGGER invoice_lines_deleted AFTER DELETE ON public.invoice_line
REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.invoice_lines_changed();
--> statement-breakpoint

-- Tahsilat/ödeme kaydı: tahsilat kasa borç / kontrol alacak; ödeme kontrol borç / kasa alacak.
CREATE FUNCTION app.payment_after_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv public.invoice%ROWTYPE;
  v_contact text;
  v_desc text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND j.status = 'draft') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id;
  SELECT c.name INTO v_contact FROM public.contact c WHERE c.tenant_id = NEW.tenant_id AND c.id = v_inv.contact_id;
  v_desc := left(CASE NEW.kind WHEN 'receipt' THEN 'Customer receipt' ELSE 'Supplier payment' END || ' · ' || coalesce(v_contact, '')
                 || ' · ' || coalesce('INV-' || lpad(v_inv.number::text, 6, '0'), v_inv.supplier_reference, ''), 500);
  UPDATE public.journal_entry j SET entry_date = NEW.pay_date, description = v_desc
   WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND (j.entry_date <> NEW.pay_date OR j.description <> v_desc);
  DELETE FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.journal_entry_id;
  INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) VALUES
    (NEW.tenant_id, NEW.journal_entry_id, 1, CASE WHEN NEW.kind = 'receipt' THEN NEW.cash_account_id ELSE v_inv.control_account_id END, NEW.amount_minor, NEW.currency),
    (NEW.tenant_id, NEW.journal_entry_id, 2, CASE WHEN NEW.kind = 'receipt' THEN v_inv.control_account_id ELSE NEW.cash_account_id END, -NEW.amount_minor, NEW.currency);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER payment_after_write AFTER INSERT OR UPDATE ON public.payment
FOR EACH ROW EXECUTE FUNCTION app.payment_after_write();
--> statement-breakpoint

-- M3 belgesi: gider kategori borç / ödeme alacak; gelir ödeme borç / kategori alacak; başlık belgeden.
CREATE FUNCTION app.ledger_document_after_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND j.status = 'draft') THEN
    RETURN NULL;
  END IF;
  UPDATE public.journal_entry j SET entry_date = NEW.doc_date, description = NEW.description
   WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND (j.entry_date <> NEW.doc_date OR j.description <> NEW.description);
  DELETE FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.journal_entry_id;
  INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) VALUES
    (NEW.tenant_id, NEW.journal_entry_id, 1, CASE WHEN NEW.kind = 'expense' THEN NEW.category_account_id ELSE NEW.payment_account_id END, NEW.amount_minor, NEW.currency),
    (NEW.tenant_id, NEW.journal_entry_id, 2, CASE WHEN NEW.kind = 'expense' THEN NEW.payment_account_id ELSE NEW.category_account_id END, -NEW.amount_minor, NEW.currency);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_document_after_write AFTER INSERT OR UPDATE ON public.ledger_document
FOR EACH ROW EXECUTE FUNCTION app.ledger_document_after_write();
--> statement-breakpoint

-- ============================================================== bağlı kayıt koruması (A25)
-- Doğrudan (tetikleyici dışından, pg_trigger_depth() = 1) yazılan satır, bağlı kayda eklenemez/değişemez/silinemez.
CREATE FUNCTION app.journal_line_linked_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  v_entry uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.entry_id ELSE NEW.entry_id END;
BEGIN
  IF pg_trigger_depth() = 1 AND (app.entry_is_linked(v_tenant, v_entry)
     OR (TG_OP = 'UPDATE' AND app.entry_is_linked(OLD.tenant_id, OLD.entry_id))) THEN
    RAISE EXCEPTION 'linked_entry_not_editable' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_line_linked_guard BEFORE INSERT OR UPDATE OR DELETE ON public.journal_line
FOR EACH ROW EXECUTE FUNCTION app.journal_line_linked_guard();
--> statement-breakpoint
-- Bağlı kaydın kaynak alanları hiç, başlığı (tarih, açıklama) doğrudan değişmez; durum geçişleri serbesttir.
CREATE OR REPLACE FUNCTION app.journal_entry_invoicing_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF (NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.source_id IS DISTINCT FROM OLD.source_id)
     AND app.entry_is_linked(OLD.tenant_id, OLD.id) THEN
    RAISE EXCEPTION 'document_link_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF pg_trigger_depth() = 1 AND (NEW.entry_date <> OLD.entry_date OR NEW.description <> OLD.description)
     AND app.entry_is_linked(OLD.tenant_id, OLD.id) THEN
    RAISE EXCEPTION 'linked_entry_not_editable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION app.journal_entry_linked_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF app.entry_is_linked(OLD.tenant_id, OLD.id) THEN
    RAISE EXCEPTION 'linked_entry_not_editable' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_linked_delete BEFORE DELETE ON public.journal_entry
FOR EACH ROW EXECUTE FUNCTION app.journal_entry_linked_delete();
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
