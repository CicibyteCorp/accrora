-- G3 vergi oranları (K172–K178, A27–A32). Şirket kendi oranlarını tanımlar; ülke kuralı ve hazır oran yok.
-- Oran sürümlüdür ve tarihlidir: sürüm yalnız eklenir (değişmez, silinmez), oran silinmez (arşivlenir).
-- Belge satırı kullandığı sürüme sabitlenir; yeni sürüm kesinleşmiş (ve taslak) belgeyi değiştirmez.
-- Muhasebe yolu değişmez (K38/A18): vergi, fatura satırında is_tax satırı, gider/gelir belgesinde üçüncü kayıt satırıdır.

CREATE TABLE public.tax_rate (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization(id) ON DELETE restrict,
  name text NOT NULL,
  kind text NOT NULL,
  status text DEFAULT 'active' NOT NULL,
  created_by text REFERENCES public.auth_user(id) ON DELETE restrict,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT tax_rate_tenant_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT tax_rate_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 100 AND name !~ '[[:cntrl:]]'),
  CONSTRAINT tax_rate_kind_check CHECK (kind IN ('vat', 'gst', 'sales_tax', 'other')),
  CONSTRAINT tax_rate_status_check CHECK (status IN ('active', 'archived'))
);
--> statement-breakpoint
CREATE INDEX tax_rate_tenant_idx ON public.tax_rate (tenant_id);
--> statement-breakpoint
CREATE TABLE public.tax_rate_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization(id) ON DELETE restrict,
  tax_rate_id uuid NOT NULL,
  -- Kesin ondalık yüzde (kayan nokta yok): 0–100, en çok 4 basamak.
  rate numeric(7, 4) NOT NULL,
  account_id uuid NOT NULL,
  effective_from date NOT NULL,
  created_by text REFERENCES public.auth_user(id) ON DELETE restrict,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT tax_rate_version_tenant_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT tax_rate_version_date_uq UNIQUE (tax_rate_id, effective_from),
  CONSTRAINT tax_rate_version_rate_check CHECK (rate >= 0 AND rate <= 100),
  CONSTRAINT tax_rate_version_date_check CHECK (effective_from BETWEEN '1900-01-01' AND '2200-12-31'),
  CONSTRAINT tax_rate_version_rate_fk FOREIGN KEY (tenant_id, tax_rate_id) REFERENCES public.tax_rate (tenant_id, id) ON DELETE restrict,
  CONSTRAINT tax_rate_version_account_fk FOREIGN KEY (tenant_id, account_id) REFERENCES public.account (tenant_id, id) ON DELETE restrict
);
--> statement-breakpoint

-- Fatura satırı: vergi satırı (is_tax) kullandığı sürüme, matrahına, hesaplanan tutarına ve matrah satırına bağlıdır.
-- Uygulanan tutar amount_minor'dır; hesaplanandan farklıysa kullanıcı değiştirmiştir (görünür, K176).
ALTER TABLE public.invoice_line
  ADD COLUMN tax_rate_version_id uuid,
  ADD COLUMN tax_base_minor bigint,
  ADD COLUMN tax_computed_minor bigint,
  ADD COLUMN tax_base_line_no integer;
--> statement-breakpoint
ALTER TABLE public.invoice_line
  ADD CONSTRAINT invoice_line_tax_rate_fk FOREIGN KEY (tenant_id, tax_rate_version_id) REFERENCES public.tax_rate_version (tenant_id, id) ON DELETE restrict,
  ADD CONSTRAINT invoice_line_tax_rate_check CHECK (
    (tax_rate_version_id IS NULL AND tax_base_minor IS NULL AND tax_computed_minor IS NULL AND tax_base_line_no IS NULL)
    OR (tax_rate_version_id IS NOT NULL AND is_tax AND tax_base_minor > 0 AND tax_computed_minor >= 0
        AND tax_base_line_no >= 1 AND tax_base_line_no < line_no));
--> statement-breakpoint

-- Gider/gelir belgesi: amount_minor brüt (ödenen/tahsil edilen) kalır; vergi ayrı sütundur, net = brüt − vergi > 0.
ALTER TABLE public.ledger_document
  ADD COLUMN tax_rate_version_id uuid,
  ADD COLUMN tax_account_id uuid,
  ADD COLUMN tax_minor bigint DEFAULT 0 NOT NULL,
  ADD COLUMN tax_computed_minor bigint;
--> statement-breakpoint
ALTER TABLE public.ledger_document
  ADD CONSTRAINT ledger_document_tax_rate_fk FOREIGN KEY (tenant_id, tax_rate_version_id) REFERENCES public.tax_rate_version (tenant_id, id) ON DELETE restrict,
  ADD CONSTRAINT ledger_document_tax_account_fk FOREIGN KEY (tenant_id, tax_account_id) REFERENCES public.account (tenant_id, id) ON DELETE restrict,
  ADD CONSTRAINT ledger_document_tax_check CHECK (
    (tax_rate_version_id IS NULL AND tax_account_id IS NULL AND tax_minor = 0 AND tax_computed_minor IS NULL)
    OR (tax_rate_version_id IS NOT NULL AND tax_account_id IS NOT NULL AND tax_minor >= 0 AND tax_computed_minor >= 0 AND tax_minor < amount_minor));
--> statement-breakpoint
CREATE INDEX invoice_line_tax_rate_idx ON public.invoice_line (tenant_id, tax_rate_version_id) WHERE tax_rate_version_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX ledger_document_tax_rate_idx ON public.ledger_document (tenant_id, tax_rate_version_id) WHERE tax_rate_version_id IS NOT NULL;
--> statement-breakpoint

-- ============================================================== kurallar
-- Vergi hesabı: vergi borcu/tahakkuk/diğer borç veya diğer varlık/peşin ödenen (indirilecek vergi). Kasa/banka, alacak,
-- borç, kredi kartı, gelir, gider ve özkaynak olamaz (K57'nin hesap kuralını daraltır).
CREATE FUNCTION app.is_tax_account(p_tenant uuid, p_account uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.account a WHERE a.tenant_id = p_tenant AND a.id = p_account
    AND ((a.type = 'liability' AND a.subtype IN ('tax_payable', 'accrued', 'other_liability'))
      OR (a.type = 'asset' AND a.subtype IN ('other_asset', 'prepayment'))))
$$;
--> statement-breakpoint
CREATE FUNCTION app.tax_rate_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tax_rate_no_delete' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.kind <> OLD.kind
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'tax_rate_identity_immutable' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    NEW.created_by := app.current_user_id();
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER tax_rate_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.tax_rate
FOR EACH ROW EXECUTE FUNCTION app.tax_rate_before_write();
--> statement-breakpoint
CREATE TRIGGER tax_rate_no_truncate BEFORE TRUNCATE ON public.tax_rate
FOR EACH STATEMENT EXECUTE FUNCTION app.ledger_append_only();
--> statement-breakpoint

-- Yeni sürüm: oran satırı kilitlenir (eşzamanlı sürüm eklemeleri sıralanır), tarih son sürümden sonra olmalı,
-- oran arşivli olamaz, hesap vergi hesabı olmalı.
CREATE FUNCTION app.tax_rate_version_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
  v_last date;
BEGIN
  SELECT r.status INTO v_status FROM public.tax_rate r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.tax_rate_id FOR UPDATE;
  IF v_status = 'archived' THEN
    RAISE EXCEPTION 'tax_rate_archived' USING ERRCODE = 'P0001';
  END IF;
  SELECT max(v.effective_from) INTO v_last FROM public.tax_rate_version v WHERE v.tenant_id = NEW.tenant_id AND v.tax_rate_id = NEW.tax_rate_id;
  IF v_last IS NOT NULL AND NEW.effective_from <= v_last THEN
    RAISE EXCEPTION 'tax_rate_version_order' USING ERRCODE = 'P0001';
  END IF;
  IF NOT app.is_tax_account(NEW.tenant_id, NEW.account_id) THEN
    RAISE EXCEPTION 'invalid_tax_account' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_by := app.current_user_id();
  NEW.created_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER tax_rate_version_before_insert BEFORE INSERT ON public.tax_rate_version
FOR EACH ROW EXECUTE FUNCTION app.tax_rate_version_before_insert();
--> statement-breakpoint
CREATE FUNCTION app.tax_rate_version_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'tax_rate_version_immutable' USING ERRCODE = 'P0001';
END
$$;
--> statement-breakpoint
CREATE TRIGGER tax_rate_version_no_change BEFORE UPDATE OR DELETE ON public.tax_rate_version
FOR EACH ROW EXECUTE FUNCTION app.tax_rate_version_immutable();
--> statement-breakpoint
CREATE TRIGGER tax_rate_version_no_truncate BEFORE TRUNCATE ON public.tax_rate_version
FOR EACH STATEMENT EXECUTE FUNCTION app.tax_rate_version_immutable();
--> statement-breakpoint

-- Sürüme bağlı yeni satır: oran etkin olmalı (oran satırı paylaşımlı kilitlenir: arşivle sıralanır) ve satırın hesabı
-- sürümün hesabı olmalı. Var olan taslak, arşivden sonra da gördüğü oranla kesinleşebilir (K177).
CREATE FUNCTION app.tax_line_guard(p_tenant uuid, p_version uuid, p_account uuid, p_check_active boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_account uuid;
  v_status text;
BEGIN
  SELECT v.account_id, r.status INTO v_account, v_status
    FROM public.tax_rate_version v JOIN public.tax_rate r ON r.tenant_id = v.tenant_id AND r.id = v.tax_rate_id
   WHERE v.tenant_id = p_tenant AND v.id = p_version
   FOR SHARE OF r;
  IF NOT FOUND THEN
    RETURN; -- yabancı anahtar reddeder
  END IF;
  IF p_check_active AND v_status <> 'active' THEN
    RAISE EXCEPTION 'tax_rate_archived' USING ERRCODE = 'P0001';
  END IF;
  IF p_account IS DISTINCT FROM v_account THEN
    RAISE EXCEPTION 'tax_line_account' USING ERRCODE = 'P0001';
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION app.invoice_line_tax_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.tax_rate_version_id IS NOT NULL THEN
    PERFORM app.tax_line_guard(NEW.tenant_id, NEW.tax_rate_version_id, NEW.account_id,
      TG_OP = 'INSERT' OR NEW.tax_rate_version_id IS DISTINCT FROM OLD.tax_rate_version_id);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_line_tax_guard BEFORE INSERT OR UPDATE ON public.invoice_line
FOR EACH ROW EXECUTE FUNCTION app.invoice_line_tax_guard();
--> statement-breakpoint
CREATE FUNCTION app.ledger_document_tax_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.tax_rate_version_id IS NOT NULL THEN
    PERFORM app.tax_line_guard(NEW.tenant_id, NEW.tax_rate_version_id, NEW.tax_account_id,
      TG_OP = 'INSERT' OR NEW.tax_rate_version_id IS DISTINCT FROM OLD.tax_rate_version_id);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_document_tax_guard BEFORE INSERT OR UPDATE ON public.ledger_document
FOR EACH ROW EXECUTE FUNCTION app.ledger_document_tax_guard();
--> statement-breakpoint

-- Belgenin kaydı (K38, A25): vergi varsa üçüncü satır. Gider: kategori borç (net), ödeme alacak (brüt), vergi borç.
-- Gelir: ödeme borç (brüt), kategori alacak (net), vergi alacak.
CREATE OR REPLACE FUNCTION app.ledger_document_after_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_net bigint := NEW.amount_minor - NEW.tax_minor;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND j.status = 'draft') THEN
    RETURN NULL;
  END IF;
  UPDATE public.journal_entry j SET entry_date = NEW.doc_date, description = NEW.description
   WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND (j.entry_date <> NEW.doc_date OR j.description <> NEW.description);
  DELETE FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.journal_entry_id;
  IF NEW.kind = 'expense' THEN
    INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) VALUES
      (NEW.tenant_id, NEW.journal_entry_id, 1, NEW.category_account_id, v_net, NEW.currency),
      (NEW.tenant_id, NEW.journal_entry_id, 2, NEW.payment_account_id, -NEW.amount_minor, NEW.currency);
  ELSE
    INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) VALUES
      (NEW.tenant_id, NEW.journal_entry_id, 1, NEW.payment_account_id, NEW.amount_minor, NEW.currency),
      (NEW.tenant_id, NEW.journal_entry_id, 2, NEW.category_account_id, -v_net, NEW.currency);
  END IF;
  IF NEW.tax_minor > 0 THEN
    INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) VALUES
      (NEW.tenant_id, NEW.journal_entry_id, 3, NEW.tax_account_id,
       CASE WHEN NEW.kind = 'expense' THEN NEW.tax_minor ELSE -NEW.tax_minor END, NEW.currency);
  END IF;
  RETURN NULL;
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
  v_debit_amount bigint;
  v_credit_amount bigint;
  v_tax bigint;
  v_lines integer;
BEGIN
  -- Ters kayıt belgenin kaynak bağlantısını taşır ama belgeye ait değildir; aynalığı defter motoru zorlar.
  IF NEW.status <> 'posted' OR NEW.entry_type = 'reversal' THEN
    RETURN NULL;
  END IF;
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
    v_debit := v_doc.category_account_id; v_debit_amount := v_doc.amount_minor - v_doc.tax_minor;
    v_credit := v_doc.payment_account_id; v_credit_amount := v_doc.amount_minor;
    v_tax := v_doc.tax_minor;
  ELSE
    v_debit := v_doc.payment_account_id; v_debit_amount := v_doc.amount_minor;
    v_credit := v_doc.category_account_id; v_credit_amount := v_doc.amount_minor - v_doc.tax_minor;
    v_tax := -v_doc.tax_minor;
  END IF;
  -- PL/pgSQL IF koşulunda CASE … THEN kullanılamaz (IF'in THEN'i sanılır): beklenen satır sayısı ayrı değişkende.
  v_lines := 2;
  IF v_doc.tax_minor > 0 THEN
    v_lines := 3;
  END IF;
  IF (SELECT count(*) FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id) <> v_lines
     OR NOT EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id
                     AND l.account_id = v_debit AND l.amount_minor = v_debit_amount)
     OR NOT EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id
                     AND l.account_id = v_credit AND l.amount_minor = -v_credit_amount)
     OR (v_doc.tax_minor > 0 AND NOT EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id
                     AND l.account_id = v_doc.tax_account_id AND l.amount_minor = v_tax)) THEN
    RAISE EXCEPTION 'document_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint

-- ============================================================== yetkiler ve RLS
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (name, status) ON public.tax_rate TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.tax_rate_version TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (tax_rate_version_id, tax_account_id, tax_minor, tax_computed_minor) ON public.ledger_document TO accrora_app;
--> statement-breakpoint
ALTER TABLE public.tax_rate ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tax_rate_version ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tax_rate_select ON public.tax_rate FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY tax_rate_insert ON public.tax_rate FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY tax_rate_update ON public.tax_rate FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY tax_rate_version_select ON public.tax_rate_version FOR SELECT TO accrora_app USING (app.ledger_reader(tenant_id));
--> statement-breakpoint
CREATE POLICY tax_rate_version_insert ON public.tax_rate_version FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
