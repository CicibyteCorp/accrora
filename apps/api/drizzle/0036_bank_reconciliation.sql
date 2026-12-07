-- M5 banka ekstresi aktarımı ve mutabakat (DECISIONS K201–K208, ACCOUNTING_RULES A46–A50). 0000–0035 değiştirilmez.
--  * Ekstre aktarımı içe aktarma çekirdeğinin (0024, K134–K140) yeni türüdür: `app.import_batch.kind = 'bank_statement'`
--    ve hedef hesap (`account_id`). Ham dosya saklanmaz; önizleme verisi K137'deki 24 saat kuralına tabidir.
--  * Ekstre satırı (`bank_statement_line`) defter kaydı DEĞİLDİR; satır yalnız eklenir, değişmez, silinmez. Geri alma
--    satırı `undone` yapar (kalır). Yalnız `document_id` (satırdan oluşturulan belge) bir kez yazılabilir.
--  * Eşleşme (`bank_match` + `bank_match_item`): bir ekstre satırı ↔ bir veya daha çok defter satırı ya da tersi; iki
--    tarafın toplamı hesap para biriminde eşittir (ertelenmiş kısıt, işlem sonunda). Etkin eşleşmede her satır bir kez.
--    Eşleşme silinmez, `removed` olur. Kalemler yalnız eşleşmenin oluşturulduğu işlemde eklenir.
--  * Mutabakat kilidi (`bank_reconciliation`, K29 kilit tarihi modelinin hesap başına karşılığı): hesabın mutabık tarihi
--    = kilitli kayıtların en büyük tarihi. Bu tarihe kadar: eşleşme oluşturulamaz/kaldırılamaz (ekstre tarafı), ekstre
--    satırı eklenemez/geri alınamaz, bu hesaba satırı olan kayıt kesinleşemez. Kilit yalnız açılır (son kilit), silinmez.
--  * Hepsi yalnız sahip/yönetici (RLS; API `bank.manage`). Hesap başına danışma kilidi eşzamanlı işleri sıralar.

ALTER TABLE app.import_batch DROP CONSTRAINT import_batch_kind_check;
--> statement-breakpoint
ALTER TABLE app.import_batch ADD CONSTRAINT import_batch_kind_check CHECK (kind IN ('accounts', 'contacts', 'bank_statement'));
--> statement-breakpoint
ALTER TABLE app.import_batch ADD COLUMN account_id uuid;
--> statement-breakpoint
ALTER TABLE app.import_batch ADD CONSTRAINT import_batch_account_fk FOREIGN KEY (tenant_id, account_id)
  REFERENCES public.account (tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE app.import_batch ADD CONSTRAINT import_batch_account_check CHECK ((kind = 'bank_statement') = (account_id IS NOT NULL));
--> statement-breakpoint
-- Hesap başına danışma kilidi: eşleşme, satır ekleme/geri alma, kesinleştirme ve mutabakat kilidi aynı sırada çalışır.
CREATE FUNCTION app.bank_lock(p_tenant uuid, p_account uuid) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp
AS $$ SELECT pg_advisory_xact_lock(hashtextextended('accrora.bank:' || p_tenant::text || ':' || p_account::text, 0)) $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.bank_lock(uuid, uuid) TO accrora_app;
--> statement-breakpoint
CREATE TABLE public.bank_statement_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization (id) ON DELETE RESTRICT,
  account_id uuid NOT NULL,
  import_batch_id uuid NOT NULL,
  row_no integer NOT NULL,
  txn_date date NOT NULL,
  description text NOT NULL DEFAULT '',
  amount_minor bigint NOT NULL,
  currency text NOT NULL REFERENCES public.currency (code) ON DELETE RESTRICT,
  balance_minor bigint,
  external_id text,
  fingerprint text NOT NULL,
  -- Kullanıcının açıkça "yine de aktar" dediği olası mükerrer (K203); boşsa işaretlenmemişti.
  duplicate_reason text,
  status text NOT NULL DEFAULT 'active',
  document_id uuid,
  created_by text NOT NULL REFERENCES public.auth_user (id) ON DELETE RESTRICT,
  created_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT bank_statement_line_tenant_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT bank_statement_line_row_uq UNIQUE (tenant_id, import_batch_id, row_no),
  CONSTRAINT bank_statement_line_account_fk FOREIGN KEY (tenant_id, account_id) REFERENCES public.account (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT bank_statement_line_batch_fk FOREIGN KEY (tenant_id, import_batch_id) REFERENCES app.import_batch (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT bank_statement_line_document_fk FOREIGN KEY (tenant_id, document_id) REFERENCES public.ledger_document (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT bank_statement_line_amount_check CHECK (amount_minor <> 0),
  CONSTRAINT bank_statement_line_row_check CHECK (row_no BETWEEN 2 AND 1000000),
  CONSTRAINT bank_statement_line_date_check CHECK (txn_date BETWEEN '1900-01-01' AND '2200-12-31'),
  CONSTRAINT bank_statement_line_description_check CHECK (length(description) <= 500),
  CONSTRAINT bank_statement_line_external_check CHECK (external_id IS NULL OR length(external_id) BETWEEN 1 AND 100),
  CONSTRAINT bank_statement_line_fingerprint_check CHECK (length(fingerprint) BETWEEN 1 AND 700),
  CONSTRAINT bank_statement_line_duplicate_check CHECK (duplicate_reason IS NULL OR duplicate_reason IN ('possible_duplicate', 'duplicate_in_file')),
  CONSTRAINT bank_statement_line_status_check CHECK (status IN ('active', 'undone'))
);
--> statement-breakpoint
-- Dış kimlik (bankanın işlem numarası) hesapta etkin satırlar arasında tekildir: aynı işlem iki kez aktarılamaz (K202).
CREATE UNIQUE INDEX bank_statement_line_external_uq ON public.bank_statement_line (tenant_id, account_id, external_id)
  WHERE status = 'active' AND external_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX bank_statement_line_account_date_idx ON public.bank_statement_line (tenant_id, account_id, txn_date) WHERE status = 'active';
--> statement-breakpoint
CREATE INDEX bank_statement_line_fingerprint_idx ON public.bank_statement_line (tenant_id, account_id, fingerprint) WHERE status = 'active';
--> statement-breakpoint
CREATE TABLE public.bank_match (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization (id) ON DELETE RESTRICT,
  account_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_txid bigint NOT NULL DEFAULT txid_current(),
  created_by text NOT NULL REFERENCES public.auth_user (id) ON DELETE RESTRICT,
  created_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  removed_by text REFERENCES public.auth_user (id) ON DELETE RESTRICT,
  removed_at timestamp with time zone,
  CONSTRAINT bank_match_tenant_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT bank_match_tenant_id_account_uq UNIQUE (tenant_id, id, account_id),
  CONSTRAINT bank_match_account_fk FOREIGN KEY (tenant_id, account_id) REFERENCES public.account (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT bank_match_status_check CHECK (status IN ('active', 'removed')),
  CONSTRAINT bank_match_removed_check CHECK ((status = 'removed') = (removed_by IS NOT NULL AND removed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE public.bank_match_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization (id) ON DELETE RESTRICT,
  match_id uuid NOT NULL,
  account_id uuid NOT NULL,
  statement_line_id uuid,
  -- Yabancı anahtar yok (journal_line'a başvuru, defterin TRUNCATE korumasını FK hatasıyla gölgelerdi); varlık, kiracı,
  -- hesap ve kesinleşmişlik ekleme tetikleyicisinde denetlenir; kesinleşmiş satır silinemez (A8).
  journal_line_id uuid,
  active boolean NOT NULL DEFAULT true,
  CONSTRAINT bank_match_item_match_fk FOREIGN KEY (tenant_id, match_id, account_id) REFERENCES public.bank_match (tenant_id, id, account_id) ON DELETE RESTRICT,
  CONSTRAINT bank_match_item_line_fk FOREIGN KEY (tenant_id, statement_line_id) REFERENCES public.bank_statement_line (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT bank_match_item_side_check CHECK ((statement_line_id IS NULL) <> (journal_line_id IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX bank_match_item_statement_uq ON public.bank_match_item (statement_line_id) WHERE active AND statement_line_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX bank_match_item_journal_uq ON public.bank_match_item (journal_line_id) WHERE active AND journal_line_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX bank_match_item_match_idx ON public.bank_match_item (tenant_id, match_id);
--> statement-breakpoint
CREATE TABLE public.bank_reconciliation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.organization (id) ON DELETE RESTRICT,
  account_id uuid NOT NULL,
  statement_date date NOT NULL,
  statement_balance_minor bigint NOT NULL,
  opening_balance_minor bigint NOT NULL,
  ledger_balance_minor bigint NOT NULL,
  outstanding_minor bigint NOT NULL DEFAULT 0,
  currency text NOT NULL REFERENCES public.currency (code) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'locked',
  locked_by text NOT NULL REFERENCES public.auth_user (id) ON DELETE RESTRICT,
  locked_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  unlocked_by text REFERENCES public.auth_user (id) ON DELETE RESTRICT,
  unlocked_at timestamp with time zone,
  unlock_reason text,
  CONSTRAINT bank_reconciliation_tenant_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT bank_reconciliation_account_fk FOREIGN KEY (tenant_id, account_id) REFERENCES public.account (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT bank_reconciliation_date_check CHECK (statement_date BETWEEN '1900-01-01' AND '2200-12-31'),
  CONSTRAINT bank_reconciliation_status_check CHECK (status IN ('locked', 'unlocked')),
  CONSTRAINT bank_reconciliation_unlock_check CHECK ((status = 'unlocked') = (unlocked_by IS NOT NULL AND unlocked_at IS NOT NULL
    AND unlock_reason IS NOT NULL AND length(btrim(unlock_reason)) BETWEEN 1 AND 500))
);
--> statement-breakpoint
CREATE INDEX bank_reconciliation_account_idx ON public.bank_reconciliation (tenant_id, account_id, statement_date) WHERE status = 'locked';
--> statement-breakpoint
-- Hesabın mutabık tarihi (kilitli en büyük tarih) ya da null. Tanımlayıcı haklarıyla: kesinleştirme koruması
-- muhasebeci rolüyle de çalışır (RLS bu tabloyu ona göstermez); yalnız verilen kiracı ve hesap okunur.
CREATE FUNCTION app.bank_reconciled_through(p_tenant uuid, p_account uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT max(r.statement_date) FROM public.bank_reconciliation r
   WHERE r.tenant_id = p_tenant AND r.account_id = p_account AND r.status = 'locked'
     -- Yalnız oturumun kiracısı: başka kiracının hesap kimliğiyle çağrı hiçbir şey öğrenmez.
     AND p_tenant = app.current_tenant_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.bank_reconciled_through(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.bank_reconciled_through(uuid, uuid) TO accrora_app;
--> statement-breakpoint
-- Ekstre satırının hesabı kasa/banka veya kredi kartı olmalı; satırın para birimi hesabınkidir (G4: yoksa ana para birimi).
CREATE FUNCTION app.bank_statement_line_before_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_kind text; v_batch_account uuid; v_batch_status text;
  v_subtype text; v_status text; v_currency text; v_through date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank_line_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT b.kind, b.account_id, b.status INTO v_kind, v_batch_account, v_batch_status
      FROM app.import_batch b WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.import_batch_id;
    IF v_kind IS DISTINCT FROM 'bank_statement' OR v_batch_account IS DISTINCT FROM NEW.account_id OR v_batch_status IS DISTINCT FROM 'staged' THEN
      RAISE EXCEPTION 'invalid_bank_account' USING ERRCODE = 'P0001';
    END IF;
    SELECT a.subtype, a.status, coalesce(a.currency, o.base_currency) INTO v_subtype, v_status, v_currency
      FROM public.account a JOIN public.organization o ON o.id = a.tenant_id
     WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.account_id;
    IF v_subtype IS NULL OR v_subtype NOT IN ('cash_bank', 'credit_card') OR v_status <> 'active' THEN
      RAISE EXCEPTION 'invalid_bank_account' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.currency <> v_currency THEN
      RAISE EXCEPTION 'account_currency_mismatch' USING ERRCODE = 'P0001';
    END IF;
    NEW.status := 'active';
    NEW.document_id := NULL;
    PERFORM app.bank_lock(NEW.tenant_id, NEW.account_id);
    v_through := app.bank_reconciled_through(NEW.tenant_id, NEW.account_id);
    IF v_through IS NOT NULL AND NEW.txn_date <= v_through THEN
      RAISE EXCEPTION 'bank_period_reconciled' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: yalnız active → undone ve bir kez document_id.
  IF (to_jsonb(NEW) - 'status' - 'document_id') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'document_id') THEN
    RAISE EXCEPTION 'bank_line_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.document_id IS DISTINCT FROM OLD.document_id AND OLD.document_id IS NOT NULL THEN
    RAISE EXCEPTION 'bank_line_has_document' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (OLD.status = 'active' AND NEW.status = 'undone') THEN
      RAISE EXCEPTION 'bank_line_immutable' USING ERRCODE = 'P0001';
    END IF;
    PERFORM app.bank_lock(NEW.tenant_id, NEW.account_id);
    IF EXISTS (SELECT 1 FROM public.bank_match_item i WHERE i.statement_line_id = NEW.id AND i.active) THEN
      RAISE EXCEPTION 'bank_lines_matched' USING ERRCODE = 'P0001';
    END IF;
    v_through := app.bank_reconciled_through(NEW.tenant_id, NEW.account_id);
    IF v_through IS NOT NULL AND NEW.txn_date <= v_through THEN
      RAISE EXCEPTION 'bank_period_reconciled' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statement_line_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.bank_statement_line
FOR EACH ROW EXECUTE FUNCTION app.bank_statement_line_before_write();
--> statement-breakpoint
CREATE FUNCTION app.bank_no_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$ BEGIN RAISE EXCEPTION 'bank_line_immutable' USING ERRCODE = 'P0001'; END $$;
--> statement-breakpoint
CREATE TRIGGER bank_statement_line_no_truncate BEFORE TRUNCATE ON public.bank_statement_line FOR EACH STATEMENT EXECUTE FUNCTION app.bank_no_truncate();
--> statement-breakpoint
CREATE TRIGGER bank_match_no_truncate BEFORE TRUNCATE ON public.bank_match FOR EACH STATEMENT EXECUTE FUNCTION app.bank_no_truncate();
--> statement-breakpoint
CREATE TRIGGER bank_match_item_no_truncate BEFORE TRUNCATE ON public.bank_match_item FOR EACH STATEMENT EXECUTE FUNCTION app.bank_no_truncate();
--> statement-breakpoint
CREATE TRIGGER bank_reconciliation_no_truncate BEFORE TRUNCATE ON public.bank_reconciliation FOR EACH STATEMENT EXECUTE FUNCTION app.bank_no_truncate();
--> statement-breakpoint
-- Eşleşme: oluşturulurken etkin; yalnız active → removed (kaldıran ve zaman dolu). Ekstre tarafında mutabık tarihe kadar
-- bir satır varsa kaldırılamaz (A50). Silme yok. Kaldırılınca kalemler pasifleşir.
CREATE FUNCTION app.bank_match_before_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_through date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank_match_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'active';
    NEW.removed_by := NULL;
    NEW.removed_at := NULL;
    NEW.created_txid := txid_current();
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'removed_by' - 'removed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'removed_by' - 'removed_at')
     OR NOT (OLD.status = 'active' AND NEW.status = 'removed') THEN
    RAISE EXCEPTION 'bank_match_immutable' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.bank_lock(NEW.tenant_id, NEW.account_id);
  v_through := app.bank_reconciled_through(NEW.tenant_id, NEW.account_id);
  IF v_through IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.bank_match_item i JOIN public.bank_statement_line s ON s.tenant_id = i.tenant_id AND s.id = i.statement_line_id
     WHERE i.tenant_id = NEW.tenant_id AND i.match_id = NEW.id AND s.txn_date <= v_through) THEN
    RAISE EXCEPTION 'bank_reconciliation_locked' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER bank_match_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.bank_match
FOR EACH ROW EXECUTE FUNCTION app.bank_match_before_write();
--> statement-breakpoint
CREATE FUNCTION app.bank_match_after_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  UPDATE public.bank_match_item SET active = false WHERE tenant_id = NEW.tenant_id AND match_id = NEW.id AND active;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER bank_match_after_update AFTER UPDATE OF status ON public.bank_match
FOR EACH ROW WHEN (NEW.status = 'removed' AND OLD.status = 'active') EXECUTE FUNCTION app.bank_match_after_update();
--> statement-breakpoint
-- Kalem: eşleşmenin oluşturulduğu işlemde eklenir; ekstre satırı aynı hesabın etkin satırı ve mutabık tarihten sonra;
-- defter satırı aynı hesabın kesinleşmiş satırı. Güncelleme yalnız active true → false (eşleşme kaldırılınca). Silme yok.
CREATE FUNCTION app.bank_match_item_before_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text; v_txid bigint; v_through date; v_ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank_match_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'active') IS DISTINCT FROM (to_jsonb(OLD) - 'active') OR NOT (OLD.active AND NOT NEW.active)
       OR NOT EXISTS (SELECT 1 FROM public.bank_match m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.match_id AND m.status = 'removed') THEN
      RAISE EXCEPTION 'bank_match_immutable' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  SELECT m.status, m.created_txid INTO v_status, v_txid FROM public.bank_match m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.match_id;
  IF v_status IS DISTINCT FROM 'active' OR v_txid IS DISTINCT FROM txid_current() THEN
    RAISE EXCEPTION 'bank_match_immutable' USING ERRCODE = 'P0001';
  END IF;
  NEW.active := true;
  PERFORM app.bank_lock(NEW.tenant_id, NEW.account_id);
  IF NEW.statement_line_id IS NOT NULL THEN
    v_through := app.bank_reconciled_through(NEW.tenant_id, NEW.account_id);
    SELECT s.account_id = NEW.account_id AND s.status = 'active' AND (v_through IS NULL OR s.txn_date > v_through)
      INTO v_ok FROM public.bank_statement_line s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.statement_line_id;
    IF v_ok IS NULL THEN
      RAISE EXCEPTION 'invalid_match_line' USING ERRCODE = 'P0001';
    END IF;
    IF NOT v_ok THEN
      IF v_through IS NOT NULL AND EXISTS (SELECT 1 FROM public.bank_statement_line s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.statement_line_id AND s.txn_date <= v_through) THEN
        RAISE EXCEPTION 'bank_reconciliation_locked' USING ERRCODE = 'P0001';
      END IF;
      RAISE EXCEPTION 'invalid_match_line' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT l.account_id = NEW.account_id AND e.status = 'posted' INTO v_ok
      FROM public.journal_line l JOIN public.journal_entry e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
     WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.journal_line_id;
    IF v_ok IS NOT TRUE THEN
      RAISE EXCEPTION 'invalid_match_line' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER bank_match_item_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.bank_match_item
FOR EACH ROW EXECUTE FUNCTION app.bank_match_item_before_write();
--> statement-breakpoint
-- İşlem sonunda: iki tarafta da en az bir kalem, ikisi birden çok olamaz, toplamlar hesap para biriminde eşit (A47).
CREATE FUNCTION app.bank_match_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ns integer; v_nj integer; v_s numeric; v_j numeric;
BEGIN
  SELECT count(*) FILTER (WHERE i.statement_line_id IS NOT NULL), count(*) FILTER (WHERE i.journal_line_id IS NOT NULL),
         coalesce(sum(s.amount_minor), 0),
         coalesce(sum(CASE WHEN a.currency IS NULL THEN l.amount_minor ELSE l.tx_amount_minor END), 0)
    INTO v_ns, v_nj, v_s, v_j
    FROM public.bank_match_item i
    LEFT JOIN public.bank_statement_line s ON s.tenant_id = i.tenant_id AND s.id = i.statement_line_id
    LEFT JOIN public.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
    LEFT JOIN public.account a ON a.tenant_id = i.tenant_id AND a.id = i.account_id
   WHERE i.tenant_id = NEW.tenant_id AND i.match_id = NEW.match_id;
  IF v_ns < 1 OR v_nj < 1 OR (v_ns > 1 AND v_nj > 1) THEN
    RAISE EXCEPTION 'invalid_match_shape' USING ERRCODE = 'P0001';
  END IF;
  IF v_s <> v_j THEN
    RAISE EXCEPTION 'match_amount_mismatch' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_match_item_check AFTER INSERT ON public.bank_match_item
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.bank_match_check();
--> statement-breakpoint
-- Mutabakat kilidi: yalnız kilitli eklenir, tarih hesabın mutabık tarihinden sonra; o tarihe kadar eşleşmemiş etkin ekstre
-- satırı olamaz. Güncelleme yalnız son kilidin açılması (gerekçe, açan, zaman). Silme yok.
CREATE FUNCTION app.bank_reconciliation_before_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_through date; v_subtype text; v_currency text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank_reconciliation_immutable' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.bank_lock(NEW.tenant_id, NEW.account_id);
  v_through := app.bank_reconciled_through(NEW.tenant_id, NEW.account_id);
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'locked';
    NEW.unlocked_by := NULL;
    NEW.unlocked_at := NULL;
    NEW.unlock_reason := NULL;
    SELECT a.subtype, coalesce(a.currency, o.base_currency) INTO v_subtype, v_currency
      FROM public.account a JOIN public.organization o ON o.id = a.tenant_id WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.account_id;
    IF v_subtype IS NULL OR v_subtype NOT IN ('cash_bank', 'credit_card') THEN
      RAISE EXCEPTION 'invalid_bank_account' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.currency <> v_currency THEN
      RAISE EXCEPTION 'account_currency_mismatch' USING ERRCODE = 'P0001';
    END IF;
    IF v_through IS NOT NULL AND NEW.statement_date <= v_through THEN
      RAISE EXCEPTION 'bank_period_reconciled' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bank_statement_line s
                WHERE s.tenant_id = NEW.tenant_id AND s.account_id = NEW.account_id AND s.status = 'active' AND s.txn_date <= NEW.statement_date
                  AND NOT EXISTS (SELECT 1 FROM public.bank_match_item i WHERE i.statement_line_id = s.id AND i.active)) THEN
      RAISE EXCEPTION 'reconciliation_not_ready' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'unlocked_by' - 'unlocked_at' - 'unlock_reason') IS DISTINCT FROM
     (to_jsonb(OLD) - 'status' - 'unlocked_by' - 'unlocked_at' - 'unlock_reason')
     OR NOT (OLD.status = 'locked' AND NEW.status = 'unlocked') THEN
    RAISE EXCEPTION 'bank_reconciliation_immutable' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.statement_date IS DISTINCT FROM v_through THEN
    RAISE EXCEPTION 'not_latest_reconciliation' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER bank_reconciliation_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.bank_reconciliation
FOR EACH ROW EXECUTE FUNCTION app.bank_reconciliation_before_write();
--> statement-breakpoint
-- Kesinleştirme koruması (A50): kaydın kasa/banka veya kredi kartı satırı varsa ve kayıt tarihi o hesabın mutabık
-- tarihine kadar ise kesinleşmez. Tanımlayıcı haklarıyla (muhasebeci kesinleştirse de kilidi görür).
CREATE FUNCTION app.journal_entry_bank_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r record; v_through date;
BEGIN
  FOR r IN SELECT DISTINCT l.account_id FROM public.journal_line l JOIN public.account a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
            WHERE l.tenant_id = NEW.tenant_id AND l.entry_id = NEW.id AND a.subtype IN ('cash_bank', 'credit_card') ORDER BY l.account_id
  LOOP
    PERFORM app.bank_lock(NEW.tenant_id, r.account_id);
    v_through := app.bank_reconciled_through(NEW.tenant_id, r.account_id);
    IF v_through IS NOT NULL AND NEW.entry_date <= v_through THEN
      RAISE EXCEPTION 'bank_period_reconciled' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.journal_entry_bank_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER journal_entry_bank_guard BEFORE UPDATE OF status ON public.journal_entry
FOR EACH ROW WHEN (NEW.status = 'posted' AND OLD.status IS DISTINCT FROM 'posted') EXECUTE FUNCTION app.journal_entry_bank_guard();
--> statement-breakpoint
ALTER TABLE public.bank_statement_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.bank_match ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.bank_match_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.bank_reconciliation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.bank_statement_line, public.bank_match, public.bank_match_item, public.bank_reconciliation FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, document_id) ON public.bank_statement_line TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, removed_by, removed_at) ON public.bank_match TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (active) ON public.bank_match_item TO accrora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, unlocked_by, unlocked_at, unlock_reason) ON public.bank_reconciliation TO accrora_app;
--> statement-breakpoint
-- Yalnız sahip ve yönetici, yalnız kendi kiracısında (API rol matrisi `bank.manage` ile aynı).
CREATE POLICY bank_statement_line_select ON public.bank_statement_line FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY bank_statement_line_insert ON public.bank_statement_line FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin') AND created_by = app.current_user_id());
--> statement-breakpoint
CREATE POLICY bank_statement_line_update ON public.bank_statement_line FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY bank_match_select ON public.bank_match FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY bank_match_insert ON public.bank_match FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin') AND created_by = app.current_user_id());
--> statement-breakpoint
CREATE POLICY bank_match_update ON public.bank_match FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin') AND removed_by = app.current_user_id());
--> statement-breakpoint
CREATE POLICY bank_match_item_select ON public.bank_match_item FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY bank_match_item_insert ON public.bank_match_item FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY bank_match_item_update ON public.bank_match_item FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY bank_reconciliation_select ON public.bank_reconciliation FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY bank_reconciliation_insert ON public.bank_reconciliation FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin') AND locked_by = app.current_user_id());
--> statement-breakpoint
CREATE POLICY bank_reconciliation_update ON public.bank_reconciliation FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin') AND unlocked_by = app.current_user_id());
