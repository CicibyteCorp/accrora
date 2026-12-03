-- İçe aktarma çekirdeği (DECISIONS K134–K139). 0000–0023 değiştirilmez. Parti tablosu `app` şemasında (0020–0022 gibi
-- elle yazılmış); içe aktarılan hesap ve kişi satırları `import_batch_id` taşır (geri alma bu bağla yapılır).
--
-- Saklama (K137, kurucu onayı bekler): ham dosya hiç saklanmaz. Önizleme için ayrıştırılmış hücreler (`staged_rows`)
-- ve başlıklar en çok 24 saat tutulur; uygulama, geri alma veya süre dolunca boşaltılır (`app.import_purge_expired`).
-- Parti satırı (tür, dosya adı, SHA-256, sayılar, kim/ne zaman) tekrar engeli ve geri alma için kalır; silinmez.
CREATE TABLE app.import_batch (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.organization (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('accounts', 'contacts')),
  status text NOT NULL DEFAULT 'staged' CHECK (status IN ('staged', 'applied', 'undone', 'expired')),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  encoding text NOT NULL CHECK (encoding IN ('utf-8', 'windows-1254')),
  delimiter text NOT NULL CHECK (delimiter IN (',', ';', E'\t')),
  row_count integer NOT NULL CHECK (row_count BETWEEN 1 AND 100000),
  headers jsonb NOT NULL DEFAULT '[]',
  staged_rows jsonb,
  mapping jsonb,
  summary jsonb NOT NULL DEFAULT '{}',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  applied_by text,
  applied_at timestamptz,
  undone_by text,
  undone_at timestamptz,
  CONSTRAINT import_batch_tenant_id_uq UNIQUE (tenant_id, id),
  -- Önizleme verisi yalnız hazırlıkta (staged) bulunabilir.
  CONSTRAINT import_batch_staging_check CHECK (status = 'staged' OR staged_rows IS NULL)
);
--> statement-breakpoint
-- Aynı dosya (içerik özeti) aynı organizasyonda aynı türde bir kez uygulanmış olabilir; geri alınınca serbest kalır.
CREATE UNIQUE INDEX import_batch_applied_uq ON app.import_batch (tenant_id, kind, content_sha256) WHERE status = 'applied';
--> statement-breakpoint
CREATE INDEX import_batch_tenant_created_idx ON app.import_batch (tenant_id, created_at);
--> statement-breakpoint
CREATE INDEX import_batch_expiry_idx ON app.import_batch (expires_at) WHERE status = 'staged';
--> statement-breakpoint
ALTER TABLE app.import_batch ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.import_batch FROM PUBLIC;
--> statement-breakpoint
-- Silme yetkisi yok: parti satırı kalır (geri alma = durum değişikliği).
GRANT SELECT, INSERT, UPDATE (status, headers, staged_rows, mapping, summary, applied_by, applied_at, undone_by, undone_at)
  ON app.import_batch TO accrora_app;
--> statement-breakpoint
-- Yalnız sahip ve yönetici, yalnız kendi kiracısında (API rol matrisi `import.manage` ile aynı).
CREATE POLICY import_batch_select ON app.import_batch FOR SELECT TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY import_batch_insert ON app.import_batch FOR INSERT TO accrora_app
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin')
  AND created_by = app.current_user_id() AND status = 'staged');
--> statement-breakpoint
CREATE POLICY import_batch_update ON app.import_batch FOR UPDATE TO accrora_app
USING (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'))
WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role(tenant_id) IN ('owner', 'admin'));
--> statement-breakpoint
-- Durum geçişleri: staged → applied | expired, applied → undone. Başka geçiş yok.
CREATE FUNCTION app.import_batch_before_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'staged' AND NEW.status IN ('applied', 'expired'))
    OR (OLD.status = 'applied' AND NEW.status = 'undone')
  ) THEN
    RAISE EXCEPTION 'import_invalid_transition' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER import_batch_before_update BEFORE UPDATE ON app.import_batch
FOR EACH ROW EXECUTE FUNCTION app.import_batch_before_update();
--> statement-breakpoint
-- Süresi dolan önizleme verisini tüm kiracılarda boşaltır; API saatlik ve her içe aktarma isteğinde çağırır.
CREATE FUNCTION app.import_purge_expired() RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  WITH done AS (
    UPDATE app.import_batch SET status = 'expired', staged_rows = NULL, headers = '[]'::jsonb
    WHERE status = 'staged' AND expires_at <= clock_timestamp()
    RETURNING 1
  )
  SELECT count(*)::integer FROM done
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.import_purge_expired() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.import_purge_expired() TO accrora_app;
--> statement-breakpoint
ALTER TABLE public.account ADD COLUMN import_batch_id uuid;
--> statement-breakpoint
ALTER TABLE public.account ADD CONSTRAINT account_import_batch_fk FOREIGN KEY (tenant_id, import_batch_id)
  REFERENCES app.import_batch (tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX account_import_batch_idx ON public.account (tenant_id, import_batch_id) WHERE import_batch_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.contact ADD COLUMN import_batch_id uuid;
--> statement-breakpoint
ALTER TABLE public.contact ADD CONSTRAINT contact_import_batch_fk FOREIGN KEY (tenant_id, import_batch_id)
  REFERENCES app.import_batch (tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX contact_import_batch_idx ON public.contact (tenant_id, import_batch_id) WHERE import_batch_id IS NOT NULL;
