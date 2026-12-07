-- G4 çoklu para birimi (K179–K186, A33–A37). 0000–0033 değiştirilmez; aşağıdaki tanımlar öncekilerin üzerine yazar.
-- Defter ana para biriminde kalır (K6: journal_entry → organizasyonun ana para birimi, bileşik yabancı anahtar). Belge (fatura,
-- dekont, tedarikçi faturası, tahsilat/ödeme, gelir/gider belgesi) kendi para biriminde olabilir; kur elle girilir ve belgeye
-- sabitlenir. Ana para birimindeki tutarlar uygulamada packages/core (fx.ts) ile hesaplanıp saklanır; veritabanı yuvarlamaz,
-- yalnız saklanan tutarın kurla doğru çevrim olduğunu (en çok yarım birim fark) denetler. Belgenin ana para birimindeki
-- belgeyse kur ve ana tutar sütunları boştur (null = tutar zaten ana para biriminde): eski satırlara dokunulmaz.
-- Kayıt satırları yine yalnız belgeden üretilir (A25, K38): üretim ve denetim aynı satır fonksiyonunu kullanır.

-- ============================================================== sütunlar
ALTER TABLE public.account ADD COLUMN currency text REFERENCES public.currency(code) ON DELETE restrict;
--> statement-breakpoint
ALTER TABLE public.ledger_settings ADD COLUMN fx_account_id uuid;
--> statement-breakpoint
ALTER TABLE public.ledger_settings
  ADD CONSTRAINT ledger_settings_fx_account_fk FOREIGN KEY (tenant_id, fx_account_id) REFERENCES public.account (tenant_id, id) ON DELETE restrict;
--> statement-breakpoint
ALTER TABLE public.invoice
  ADD COLUMN exchange_rate numeric(22, 10),
  ADD COLUMN base_total_minor bigint,
  ADD COLUMN settled_base_minor bigint,
  ADD COLUMN fx_account_id uuid;
--> statement-breakpoint
ALTER TABLE public.invoice
  DROP CONSTRAINT invoice_org_currency_fk,
  ADD CONSTRAINT invoice_fx_account_fk FOREIGN KEY (tenant_id, fx_account_id) REFERENCES public.account (tenant_id, id) ON DELETE restrict,
  ADD CONSTRAINT invoice_fx_check CHECK (
    (exchange_rate IS NULL) = (base_total_minor IS NULL)
    AND (exchange_rate IS NULL OR exchange_rate > 0)
    AND (base_total_minor IS NULL OR base_total_minor > 0)
    -- Dekontun faturadan taşıdığı ana tutar (A34) yalnız yabancı para dekontunda.
    AND ((kind = 'credit_note' AND exchange_rate IS NOT NULL) = (settled_base_minor IS NOT NULL))
    AND (settled_base_minor IS NULL OR settled_base_minor > 0));
--> statement-breakpoint
ALTER TABLE public.invoice_line ADD COLUMN base_amount_minor bigint;
--> statement-breakpoint
ALTER TABLE public.invoice_line ADD CONSTRAINT invoice_line_fx_check CHECK (base_amount_minor IS NULL OR base_amount_minor > 0);
--> statement-breakpoint
ALTER TABLE public.payment
  ADD COLUMN exchange_rate numeric(22, 10),
  ADD COLUMN base_amount_minor bigint,
  ADD COLUMN settled_base_minor bigint,
  ADD COLUMN fx_account_id uuid;
--> statement-breakpoint
ALTER TABLE public.payment
  DROP CONSTRAINT payment_org_currency_fk,
  ADD CONSTRAINT payment_fx_account_fk FOREIGN KEY (tenant_id, fx_account_id) REFERENCES public.account (tenant_id, id) ON DELETE restrict,
  ADD CONSTRAINT payment_fx_check CHECK (
    num_nonnulls(exchange_rate, base_amount_minor, settled_base_minor) IN (0, 3)
    AND (exchange_rate IS NULL OR exchange_rate > 0)
    AND (base_amount_minor IS NULL OR base_amount_minor > 0)
    AND (settled_base_minor IS NULL OR settled_base_minor > 0));
--> statement-breakpoint
ALTER TABLE public.ledger_document
  ADD COLUMN exchange_rate numeric(22, 10),
  ADD COLUMN base_amount_minor bigint,
  ADD COLUMN base_tax_minor bigint;
--> statement-breakpoint
ALTER TABLE public.ledger_document
  DROP CONSTRAINT ledger_document_org_currency_fk,
  ADD CONSTRAINT ledger_document_fx_check CHECK (
    num_nonnulls(exchange_rate, base_amount_minor, base_tax_minor) IN (0, 3)
    AND (exchange_rate IS NULL OR (exchange_rate > 0 AND base_amount_minor > 0 AND base_tax_minor >= 0
         AND base_tax_minor < base_amount_minor AND (tax_minor = 0) = (base_tax_minor = 0))));
--> statement-breakpoint
-- Kayıt satırı: tutar her zaman ana para birimindedir (amount_minor, kaydın para birimi). Yabancı para belgesinden gelen satır
-- işlem para birimini, tutarını ve kurunu da taşır (A33); kur farkı satırında bunlar boştur.
ALTER TABLE public.journal_line
  ADD COLUMN tx_currency text REFERENCES public.currency(code) ON DELETE restrict,
  ADD COLUMN tx_amount_minor bigint,
  ADD COLUMN exchange_rate numeric(22, 10);
--> statement-breakpoint
ALTER TABLE public.journal_line ADD CONSTRAINT journal_line_fx_check CHECK (
  num_nonnulls(tx_currency, tx_amount_minor, exchange_rate) IN (0, 3)
  AND (tx_amount_minor IS NULL OR (tx_amount_minor <> 0 AND sign(tx_amount_minor) = sign(amount_minor)))
  AND (exchange_rate IS NULL OR exchange_rate > 0));
--> statement-breakpoint

-- ============================================================== yardımcılar
CREATE FUNCTION app.org_base_currency(p_tenant uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT o.base_currency FROM public.organization o WHERE o.id = p_tenant $$;
--> statement-breakpoint
-- Saklanan ana tutar, tutar × kurun (basamaklar dahil) en çok yarım birim uzağında olmalı. Yuvarlama yönü (yarım yukarı)
-- çekirdekte tek yerde seçilir (K181); burada yuvarlanmaz, yalnız sınır denetlenir (numeric, kesin).
CREATE FUNCTION app.fx_base_ok(p_amount bigint, p_rate numeric, p_from text, p_base text, p_converted bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT abs(p_converted::numeric - p_amount::numeric * p_rate
             * (10::numeric ^ ((SELECT b.minor_units FROM public.currency b WHERE b.code = p_base)
                               - (SELECT f.minor_units FROM public.currency f WHERE f.code = p_from)))) <= 0.5
$$;
--> statement-breakpoint
-- Belgenin kur alanları: ana para birimindeki belgede kur yok; yabancı para belgesinde kur zorunlu.
CREATE FUNCTION app.fx_rate_rule(p_tenant uuid, p_currency text, p_rate numeric) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_currency = app.org_base_currency(p_tenant) THEN
    IF p_rate IS NOT NULL THEN
      RAISE EXCEPTION 'fx_base_currency_rate' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_rate IS NULL THEN
    RAISE EXCEPTION 'exchange_rate_required' USING ERRCODE = 'P0001';
  END IF;
END
$$;
--> statement-breakpoint
-- Faturaya uygulanmış uygulamaların (kesinleşmiş, iptali kesinleşmemiş tahsilat/ödeme ve dekont) taşıdığı ana tutar (A34).
CREATE FUNCTION app.invoice_settled_base(p_tenant uuid, p_invoice uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce((
    SELECT sum(coalesce(p.settled_base_minor, p.amount_minor)) FROM public.payment p
      JOIN public.journal_entry j ON j.tenant_id = p.tenant_id AND j.id = p.journal_entry_id AND j.status = 'posted'
     WHERE p.tenant_id = p_tenant AND p.invoice_id = p_invoice
       AND NOT EXISTS (SELECT 1 FROM public.document_void v JOIN public.journal_entry r ON r.tenant_id = v.tenant_id AND r.id = v.reversal_entry_id
                        WHERE v.tenant_id = p.tenant_id AND v.payment_id = p.id AND r.status = 'posted')), 0)
  + coalesce((
    SELECT sum(coalesce(c.settled_base_minor, c.total_minor)) FROM public.invoice c
      JOIN public.journal_entry j ON j.tenant_id = c.tenant_id AND j.id = c.journal_entry_id AND j.status = 'posted'
     WHERE c.tenant_id = p_tenant AND c.original_invoice_id = p_invoice AND c.kind = 'credit_note'
       AND NOT EXISTS (SELECT 1 FROM public.document_void v JOIN public.journal_entry r ON r.tenant_id = v.tenant_id AND r.id = v.reversal_entry_id
                        WHERE v.tenant_id = c.tenant_id AND v.invoice_id = c.id AND r.status = 'posted')), 0)
$$;
--> statement-breakpoint

-- ============================================================== hesap para birimi ve kur farkı hesabı
-- Hesap para birimi yalnız kasa/banka ve kredi kartı hesabında, ana para biriminden farklı; hesap kullanıldıktan sonra değişmez.
CREATE FUNCTION app.account_currency_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.currency IS NOT NULL THEN
    IF NEW.currency = app.org_base_currency(NEW.tenant_id) THEN
      RAISE EXCEPTION 'account_currency_base' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.subtype NOT IN ('cash_bank', 'credit_card') THEN
      RAISE EXCEPTION 'account_currency_subtype' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.currency IS DISTINCT FROM OLD.currency
     AND EXISTS (SELECT 1 FROM public.journal_line l WHERE l.tenant_id = OLD.tenant_id AND l.account_id = OLD.id) THEN
    RAISE EXCEPTION 'account_currency_in_use' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER account_currency_guard BEFORE INSERT OR UPDATE ON public.account
FOR EACH ROW EXECUTE FUNCTION app.account_currency_guard();
--> statement-breakpoint
-- Kur farkı hesabı: diğer gelir veya diğer gider, etkin (K183).
CREATE FUNCTION app.ledger_settings_fx_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.fx_account_id IS NOT NULL AND NEW.fx_account_id IS DISTINCT FROM OLD.fx_account_id AND NOT EXISTS (
    SELECT 1 FROM public.account a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.fx_account_id AND a.status = 'active'
       AND ((a.type = 'income' AND a.subtype = 'other_income') OR (a.type = 'expense' AND a.subtype = 'other_expense'))) THEN
    RAISE EXCEPTION 'invalid_fx_account' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_settings_fx_guard BEFORE UPDATE OF fx_account_id ON public.ledger_settings
FOR EACH ROW EXECUTE FUNCTION app.ledger_settings_fx_guard();
--> statement-breakpoint

-- ============================================================== belge kur kuralları
CREATE FUNCTION app.invoice_fx_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_orig_currency text;
BEGIN
  PERFORM app.fx_rate_rule(NEW.tenant_id, NEW.currency, NEW.exchange_rate);
  IF NEW.kind = 'credit_note' THEN
    SELECT o.currency INTO v_orig_currency FROM public.invoice o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.original_invoice_id;
    IF v_orig_currency IS DISTINCT FROM NEW.currency THEN
      RAISE EXCEPTION 'fx_currency_mismatch' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_fx_guard BEFORE INSERT OR UPDATE ON public.invoice
FOR EACH ROW EXECUTE FUNCTION app.invoice_fx_guard();
--> statement-breakpoint
CREATE FUNCTION app.invoice_line_fx_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv public.invoice%ROWTYPE;
BEGIN
  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id;
  IF NOT FOUND THEN
    RETURN NEW; -- yabancı anahtar reddeder
  END IF;
  IF v_inv.exchange_rate IS NULL THEN
    IF NEW.base_amount_minor IS NOT NULL THEN
      RAISE EXCEPTION 'fx_base_currency_rate' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.base_amount_minor IS NULL
     OR NOT app.fx_base_ok(NEW.amount_minor, v_inv.exchange_rate, v_inv.currency, app.org_base_currency(NEW.tenant_id), NEW.base_amount_minor) THEN
    RAISE EXCEPTION 'fx_base_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_line_fx_guard BEFORE INSERT OR UPDATE ON public.invoice_line
FOR EACH ROW EXECUTE FUNCTION app.invoice_line_fx_guard();
--> statement-breakpoint
-- Tahsilat/ödeme faturanın para birimindedir; kasaya giren/çıkan ana tutar ödemenin kuruyla doğru çevrimdir.
CREATE FUNCTION app.payment_fx_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv_currency text;
BEGIN
  SELECT i.currency INTO v_inv_currency FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id;
  IF v_inv_currency IS NOT NULL AND v_inv_currency <> NEW.currency THEN
    RAISE EXCEPTION 'fx_currency_mismatch' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.fx_rate_rule(NEW.tenant_id, NEW.currency, NEW.exchange_rate);
  IF NEW.exchange_rate IS NOT NULL
     AND NOT app.fx_base_ok(NEW.amount_minor, NEW.exchange_rate, NEW.currency, app.org_base_currency(NEW.tenant_id), NEW.base_amount_minor) THEN
    RAISE EXCEPTION 'fx_base_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER payment_fx_guard BEFORE INSERT OR UPDATE ON public.payment
FOR EACH ROW EXECUTE FUNCTION app.payment_fx_guard();
--> statement-breakpoint
CREATE FUNCTION app.ledger_document_fx_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_base text;
BEGIN
  PERFORM app.fx_rate_rule(NEW.tenant_id, NEW.currency, NEW.exchange_rate);
  IF NEW.exchange_rate IS NOT NULL THEN
    v_base := app.org_base_currency(NEW.tenant_id);
    IF NOT app.fx_base_ok(NEW.amount_minor, NEW.exchange_rate, NEW.currency, v_base, NEW.base_amount_minor)
       OR NOT app.fx_base_ok(NEW.tax_minor, NEW.exchange_rate, NEW.currency, v_base, NEW.base_tax_minor) THEN
      RAISE EXCEPTION 'fx_base_mismatch' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_document_fx_guard BEFORE INSERT OR UPDATE ON public.ledger_document
FOR EACH ROW EXECUTE FUNCTION app.ledger_document_fx_guard();
--> statement-breakpoint
-- Kayıt satırı: işlem para birimi ana para biriminden farklıdır; para birimli hesaba (A37) yalnız o para biriminde satır yazılır.
CREATE FUNCTION app.journal_line_fx_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_account_currency text;
BEGIN
  IF NEW.tx_currency IS NOT NULL AND NEW.tx_currency = NEW.currency THEN
    RAISE EXCEPTION 'fx_same_currency' USING ERRCODE = 'P0001';
  END IF;
  SELECT a.currency INTO v_account_currency FROM public.account a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.account_id;
  IF v_account_currency IS NOT NULL AND NEW.tx_currency IS DISTINCT FROM v_account_currency THEN
    RAISE EXCEPTION 'account_currency_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER journal_line_fx_guard BEFORE INSERT OR UPDATE ON public.journal_line
FOR EACH ROW EXECUTE FUNCTION app.journal_line_fx_guard();
--> statement-breakpoint

-- ============================================================== kayıt satırları belgeden (tek tanım: üretim ve denetim)
-- Fatura: satış → kontrol borç, satırlar alacak; dekont ve tedarikçi faturası tersi. Yabancı parada her satır kendi ana tutarıyla,
-- kontrol ana toplamla (satırların toplamı). Yabancı para dekontunda kontrol, faturadan taşınan ana tutarla kapanır; dekontun
-- kendi kuruyla fark kur farkı satırıdır (A34, A7).
CREATE FUNCTION app.invoice_entry_lines(p_tenant uuid, p_invoice uuid)
RETURNS TABLE (line_no integer, account_id uuid, amount bigint, tx_currency text, tx_amount bigint, exchange_rate numeric, description text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv public.invoice%ROWTYPE;
  v_sign bigint;
  v_fx bigint;
  v_tx text;
  v_last integer;
BEGIN
  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = p_tenant AND i.id = p_invoice;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_sign := CASE WHEN v_inv.kind = 'sales' THEN 1 ELSE -1 END;
  v_tx := CASE WHEN v_inv.exchange_rate IS NOT NULL THEN v_inv.currency END;
  RETURN QUERY SELECT 1, v_inv.control_account_id,
    v_sign * coalesce(v_inv.settled_base_minor, v_inv.base_total_minor, v_inv.total_minor),
    v_tx, CASE WHEN v_tx IS NOT NULL THEN v_sign * v_inv.total_minor END, v_inv.exchange_rate, NULL::text;
  RETURN QUERY SELECT 1 + l.line_no, l.account_id, -v_sign * coalesce(l.base_amount_minor, l.amount_minor),
    v_tx, CASE WHEN v_tx IS NOT NULL THEN -v_sign * l.amount_minor END, v_inv.exchange_rate, nullif(l.description, '')
    FROM public.invoice_line l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice;
  IF v_inv.settled_base_minor IS NOT NULL THEN
    v_fx := v_sign * (v_inv.base_total_minor - v_inv.settled_base_minor);
    IF v_fx <> 0 THEN
      IF v_inv.fx_account_id IS NULL THEN
        RAISE EXCEPTION 'fx_account_required' USING ERRCODE = 'P0001';
      END IF;
      SELECT coalesce(max(l.line_no), 0) INTO v_last FROM public.invoice_line l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice;
      RETURN QUERY SELECT v_last + 2, v_inv.fx_account_id, v_fx, NULL::text, NULL::bigint, NULL::numeric, NULL::text;
    END IF;
  END IF;
END
$$;
--> statement-breakpoint
-- Tahsilat: kasa borç (ödemenin kuruyla), kontrol alacak (faturadan taşınan); ödeme tersi. Fark kur farkı satırıdır (A34).
CREATE FUNCTION app.payment_entry_lines(p_tenant uuid, p_payment uuid)
RETURNS TABLE (line_no integer, account_id uuid, amount bigint, tx_currency text, tx_amount bigint, exchange_rate numeric, description text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_pay public.payment%ROWTYPE;
  v_control uuid;
  v_paid bigint;
  v_settled bigint;
  v_fx bigint;
  v_tx text;
BEGIN
  SELECT * INTO v_pay FROM public.payment p WHERE p.tenant_id = p_tenant AND p.id = p_payment;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT i.control_account_id INTO v_control FROM public.invoice i WHERE i.tenant_id = p_tenant AND i.id = v_pay.invoice_id;
  v_paid := coalesce(v_pay.base_amount_minor, v_pay.amount_minor);
  v_settled := coalesce(v_pay.settled_base_minor, v_pay.amount_minor);
  v_tx := CASE WHEN v_pay.exchange_rate IS NOT NULL THEN v_pay.currency END;
  IF v_pay.kind = 'receipt' THEN
    RETURN QUERY VALUES
      (1, v_pay.cash_account_id, v_paid, v_tx, CASE WHEN v_tx IS NOT NULL THEN v_pay.amount_minor END, v_pay.exchange_rate, NULL::text),
      (2, v_control, -v_settled, v_tx, CASE WHEN v_tx IS NOT NULL THEN -v_pay.amount_minor END, v_pay.exchange_rate, NULL::text);
    v_fx := v_settled - v_paid;
  ELSE
    RETURN QUERY VALUES
      (1, v_control, v_settled, v_tx, CASE WHEN v_tx IS NOT NULL THEN v_pay.amount_minor END, v_pay.exchange_rate, NULL::text),
      (2, v_pay.cash_account_id, -v_paid, v_tx, CASE WHEN v_tx IS NOT NULL THEN -v_pay.amount_minor END, v_pay.exchange_rate, NULL::text);
    v_fx := v_paid - v_settled;
  END IF;
  IF v_fx <> 0 THEN
    IF v_pay.fx_account_id IS NULL THEN
      RAISE EXCEPTION 'fx_account_required' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT 3, v_pay.fx_account_id, v_fx, NULL::text, NULL::bigint, NULL::numeric, NULL::text;
  END IF;
END
$$;
--> statement-breakpoint
-- Gelir/gider belgesi (G3 deseni): gider kategori borç (net), ödeme alacak (brüt), vergi borç; gelir tersi. Yabancı parada brüt ve
-- vergi ayrı çevrilir, net ana tutar farktır (kayıt kendiliğinden dengede).
CREATE FUNCTION app.document_entry_lines(p_tenant uuid, p_document uuid)
RETURNS TABLE (line_no integer, account_id uuid, amount bigint, tx_currency text, tx_amount bigint, exchange_rate numeric, description text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_doc public.ledger_document%ROWTYPE;
  v_gross bigint;
  v_tax bigint;
  v_sign bigint;
  v_tx text;
BEGIN
  SELECT * INTO v_doc FROM public.ledger_document d WHERE d.tenant_id = p_tenant AND d.id = p_document;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_gross := coalesce(v_doc.base_amount_minor, v_doc.amount_minor);
  v_tax := coalesce(v_doc.base_tax_minor, v_doc.tax_minor);
  v_tx := CASE WHEN v_doc.exchange_rate IS NOT NULL THEN v_doc.currency END;
  v_sign := CASE WHEN v_doc.kind = 'expense' THEN 1 ELSE -1 END;
  IF v_doc.kind = 'expense' THEN
    RETURN QUERY VALUES
      (1, v_doc.category_account_id, v_gross - v_tax, v_tx, CASE WHEN v_tx IS NOT NULL THEN v_doc.amount_minor - v_doc.tax_minor END, v_doc.exchange_rate, NULL::text),
      (2, v_doc.payment_account_id, -v_gross, v_tx, CASE WHEN v_tx IS NOT NULL THEN -v_doc.amount_minor END, v_doc.exchange_rate, NULL::text);
  ELSE
    RETURN QUERY VALUES
      (1, v_doc.payment_account_id, v_gross, v_tx, CASE WHEN v_tx IS NOT NULL THEN v_doc.amount_minor END, v_doc.exchange_rate, NULL::text),
      (2, v_doc.category_account_id, -(v_gross - v_tax), v_tx, CASE WHEN v_tx IS NOT NULL THEN -(v_doc.amount_minor - v_doc.tax_minor) END, v_doc.exchange_rate, NULL::text);
  END IF;
  IF v_doc.tax_minor > 0 THEN
    RETURN QUERY SELECT 3, v_doc.tax_account_id, v_sign * v_tax, v_tx, CASE WHEN v_tx IS NOT NULL THEN v_sign * v_doc.tax_minor END, v_doc.exchange_rate, NULL::text;
  END IF;
END
$$;
--> statement-breakpoint
-- Kaydın satırları beklenen satırlarla çoklu küme olarak aynı mı (hesap, ana tutar, işlem para birimi, işlem tutarı, kur)?
CREATE FUNCTION app.entry_lines_match(p_tenant uuid, p_entry uuid, p_kind text, p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  WITH e AS (
    SELECT x.account_id, x.amount, x.tx_currency, x.tx_amount, x.exchange_rate FROM app.invoice_entry_lines(p_tenant, p_id) x WHERE p_kind = 'invoice'
    UNION ALL
    SELECT x.account_id, x.amount, x.tx_currency, x.tx_amount, x.exchange_rate FROM app.payment_entry_lines(p_tenant, p_id) x WHERE p_kind = 'payment'
    UNION ALL
    SELECT x.account_id, x.amount, x.tx_currency, x.tx_amount, x.exchange_rate FROM app.document_entry_lines(p_tenant, p_id) x WHERE p_kind = 'document'
  ), expected AS (
    SELECT e.account_id, e.amount, e.tx_currency, e.tx_amount, e.exchange_rate, count(*) AS n FROM e GROUP BY 1, 2, 3, 4, 5
  ), actual AS (
    SELECT l.account_id, l.amount_minor, l.tx_currency, l.tx_amount_minor, l.exchange_rate, count(*) AS n FROM public.journal_line l
     WHERE l.tenant_id = p_tenant AND l.entry_id = p_entry GROUP BY 1, 2, 3, 4, 5
  )
  SELECT NOT EXISTS (SELECT * FROM expected EXCEPT SELECT * FROM actual)
     AND NOT EXISTS (SELECT * FROM actual EXCEPT SELECT * FROM expected)
$$;
--> statement-breakpoint
-- Yeni belge kendi taslak kaydına bağlanır; kayıt artık belgenin değil organizasyonun ana para birimindedir (G4).
-- Gövdeler 0016 (fatura), 0015 (ödeme) ve 0010 (gelir/gider belgesi) ile aynıdır; tek fark para birimi koşulu.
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
         AND j.entry_date = NEW.issue_date AND j.currency = app.org_base_currency(NEW.tenant_id)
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
CREATE OR REPLACE FUNCTION app.payment_before_write() RETURNS trigger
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
         AND j.entry_date = NEW.pay_date AND j.currency = app.org_base_currency(NEW.tenant_id)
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
         AND j.entry_date = NEW.doc_date AND j.currency = app.org_base_currency(NEW.tenant_id)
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
-- Üreticiler: başlık belgeden, satırlar satır fonksiyonundan (yalnız taslakta).
CREATE OR REPLACE FUNCTION app.sync_invoice_entry(p_tenant uuid, p_invoice uuid) RETURNS void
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
  INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency, description, tx_currency, tx_amount_minor, exchange_rate)
  SELECT p_tenant, v_inv.journal_entry_id, x.line_no, x.account_id, x.amount, app.org_base_currency(p_tenant), x.description, x.tx_currency, x.tx_amount, x.exchange_rate
    FROM app.invoice_entry_lines(p_tenant, p_invoice) x WHERE x.amount <> 0;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.payment_after_write() RETURNS trigger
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
  INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency, tx_currency, tx_amount_minor, exchange_rate)
  SELECT NEW.tenant_id, NEW.journal_entry_id, x.line_no, x.account_id, x.amount, app.org_base_currency(NEW.tenant_id), x.tx_currency, x.tx_amount, x.exchange_rate
    FROM app.payment_entry_lines(NEW.tenant_id, NEW.id) x WHERE x.amount <> 0;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.ledger_document_after_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.journal_entry j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND j.status = 'draft') THEN
    RETURN NULL;
  END IF;
  UPDATE public.journal_entry j SET entry_date = NEW.doc_date, description = NEW.description
   WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_entry_id AND (j.entry_date <> NEW.doc_date OR j.description <> NEW.description);
  DELETE FROM public.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.journal_entry_id;
  INSERT INTO public.journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency, tx_currency, tx_amount_minor, exchange_rate)
  SELECT NEW.tenant_id, NEW.journal_entry_id, x.line_no, x.account_id, x.amount, app.org_base_currency(NEW.tenant_id), x.tx_currency, x.tx_amount, x.exchange_rate
    FROM app.document_entry_lines(NEW.tenant_id, NEW.id) x;
  RETURN NULL;
END
$$;
--> statement-breakpoint

-- ============================================================== denetimler (kesinleştirmede, işlem sonunda)
CREATE OR REPLACE FUNCTION app.check_document_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_doc public.ledger_document%ROWTYPE;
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
  -- Kayıt ana para birimindedir (yabancı anahtar); belge kendi para biriminde olabilir (G4).
  IF NEW.source_type IS NULL OR v_doc.kind <> NEW.source_type OR v_doc.id::text <> NEW.source_id
     OR v_doc.doc_date <> NEW.entry_date
     OR NOT app.entry_lines_match(NEW.tenant_id, NEW.id, 'document', v_doc.id) THEN
    RAISE EXCEPTION 'document_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.check_invoicing_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_inv public.invoice%ROWTYPE;
  v_pay public.payment%ROWTYPE;
  v_lines numeric;
  v_base_lines numeric;
  v_base text;
BEGIN
  IF NEW.status <> 'posted' OR NEW.entry_type = 'reversal' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.journal_entry_id = NEW.id;
  IF FOUND THEN
    IF NEW.source_type IS DISTINCT FROM app.invoice_source_type(v_inv.kind) OR NEW.source_id IS DISTINCT FROM v_inv.id::text
       OR NEW.entry_date <> v_inv.issue_date
       OR (v_inv.kind <> 'bill' AND v_inv.number IS NULL) THEN
      RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
    END IF;
    SELECT coalesce(sum(l.amount_minor), 0), coalesce(sum(l.base_amount_minor), 0) INTO v_lines, v_base_lines
      FROM public.invoice_line l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = v_inv.id;
    IF v_lines <> v_inv.total_minor OR NOT EXISTS (
         SELECT 1 FROM public.invoice_line l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = v_inv.id AND NOT l.is_tax) THEN
      RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
    END IF;
    -- Yabancı parada: ana toplam satırların ana tutarlarının toplamıdır; her satır güncel kurla doğru çevrimdir (A33, A36).
    IF v_inv.exchange_rate IS NOT NULL THEN
      v_base := app.org_base_currency(NEW.tenant_id);
      IF v_base_lines <> v_inv.base_total_minor OR EXISTS (
           SELECT 1 FROM public.invoice_line l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = v_inv.id
              AND (l.base_amount_minor IS NULL OR NOT app.fx_base_ok(l.amount_minor, v_inv.exchange_rate, v_inv.currency, v_base, l.base_amount_minor))) THEN
        RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
      END IF;
    END IF;
    IF NOT app.entry_lines_match(NEW.tenant_id, NEW.id, 'invoice', v_inv.id) THEN
      RAISE EXCEPTION 'invoice_mismatch' USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;

  SELECT * INTO v_pay FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.journal_entry_id = NEW.id;
  IF FOUND THEN
    IF NEW.source_type IS DISTINCT FROM app.payment_source_type(v_pay.kind) OR NEW.source_id IS DISTINCT FROM v_pay.id::text
       OR NEW.entry_date <> v_pay.pay_date
       OR NOT app.entry_lines_match(NEW.tenant_id, NEW.id, 'payment', v_pay.id) THEN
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
-- Kesinleştirmede (işlem sonunda): (1) ters kayıt işlem para birimi ve tutarıyla da aynadır; (2) yabancı para faturasının açık
-- bakiyesini kapatan uygulamadan sonra taşınan ana tutarların toplamı faturanın ana toplamına tam eşittir (A34). Eşzamanlı
-- başka bir uygulama taslağın hesabını eskittiyse kayıt reddedilir (fx_settlement_stale); taslağa dönüp yeniden göndermek
-- taşınan tutarı yeniden hesaplar.
CREATE FUNCTION app.check_entry_fx() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_invoice uuid;
  v_inv public.invoice%ROWTYPE;
BEGIN
  IF NEW.status <> 'posted' OR OLD.status = 'posted' THEN
    RETURN NULL;
  END IF;
  IF NEW.entry_type = 'reversal' THEN
    IF EXISTS (
      (SELECT l.account_id, -l.amount_minor, l.tx_currency, -l.tx_amount_minor, l.exchange_rate, count(*) FROM public.journal_line l
        WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.reversal_of GROUP BY 1, 2, 3, 4, 5)
      EXCEPT
      (SELECT l.account_id, l.amount_minor, l.tx_currency, l.tx_amount_minor, l.exchange_rate, count(*) FROM public.journal_line l
        WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id GROUP BY 1, 2, 3, 4, 5)
    ) OR EXISTS (
      (SELECT l.account_id, l.amount_minor, l.tx_currency, l.tx_amount_minor, l.exchange_rate, count(*) FROM public.journal_line l
        WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id GROUP BY 1, 2, 3, 4, 5)
      EXCEPT
      (SELECT l.account_id, -l.amount_minor, l.tx_currency, -l.tx_amount_minor, l.exchange_rate, count(*) FROM public.journal_line l
        WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.reversal_of GROUP BY 1, 2, 3, 4, 5)
    ) THEN
      RAISE EXCEPTION 'reversal_mismatch' USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;
  SELECT p.invoice_id INTO v_invoice FROM public.payment p WHERE p.tenant_id = NEW.tenant_id AND p.journal_entry_id = NEW.id;
  IF v_invoice IS NULL THEN
    SELECT c.original_invoice_id INTO v_invoice FROM public.invoice c
     WHERE c.tenant_id = NEW.tenant_id AND c.journal_entry_id = NEW.id AND c.kind = 'credit_note';
  END IF;
  IF v_invoice IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_inv FROM public.invoice i WHERE i.tenant_id = NEW.tenant_id AND i.id = v_invoice;
  IF v_inv.exchange_rate IS NOT NULL AND app.invoice_applied_minor(NEW.tenant_id, v_invoice) = v_inv.total_minor
     AND app.invoice_settled_base(NEW.tenant_id, v_invoice) <> v_inv.base_total_minor THEN
    RAISE EXCEPTION 'fx_settlement_stale' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entry_fx_check AFTER UPDATE ON public.journal_entry
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_entry_fx();
--> statement-breakpoint

-- ============================================================== yetkiler
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT UPDATE (currency) ON public.account TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (fx_account_id) ON public.ledger_settings TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (exchange_rate, base_total_minor, settled_base_minor, fx_account_id) ON public.invoice TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (base_amount_minor) ON public.invoice_line TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (settled_base_minor, fx_account_id) ON public.payment TO accrora_app;
--> statement-breakpoint
GRANT UPDATE (exchange_rate, base_amount_minor, base_tax_minor) ON public.ledger_document TO accrora_app;
