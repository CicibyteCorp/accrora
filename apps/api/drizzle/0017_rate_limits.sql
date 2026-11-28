-- Yayın engelleri (dal web-launch): IP ve hesap başına kalıcı hız sınırı kovaları (DECISIONS K70, K71).
-- 0000–0016 değiştirilmez. Yeni tablo `app` şemasında (Drizzle şemasının dışında, 0001 gibi elle yazılmış).
--
-- Anahtar ham IP veya e-posta değil, sunucunun ürettiği SHA-256 özetidir (kova adı + değer). Satırlar silinmez:
-- pencere dolunca aynı satır yeni pencereyle yeniden başlar (anahtar başına tek satır).
-- Uygulama rolünün tabloya hiçbir yetkisi yoktur; yalnız app.rate_limit_hit çağrılır.
CREATE TABLE app.rate_limit_bucket (
  key_hash text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  window_seconds integer NOT NULL,
  hits integer NOT NULL,
  CONSTRAINT rate_limit_bucket_key_check CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT rate_limit_bucket_window_check CHECK (window_seconds BETWEEN 1 AND 604800),
  CONSTRAINT rate_limit_bucket_hits_check CHECK (hits >= 0)
);
--> statement-breakpoint
ALTER TABLE app.rate_limit_bucket ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.rate_limit_bucket FROM PUBLIC;
--> statement-breakpoint
-- Sabit pencere. p_consume = true: sınırın altındaysa bir hak tüketir ve true döner; sınırdaysa tüketmeden
-- false döner. p_consume = false: yalnız bakar (başarısız giriş sayacı gibi sonradan tüketilen kovalar).
-- Eşzamanlı isteklerde satır kilidi (INSERT … ON CONFLICT … DO UPDATE) aynı son hakkı iki kez vermez.
CREATE FUNCTION app.rate_limit_hit(p_key_hash text, p_window_seconds integer, p_max integer, p_consume boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_row app.rate_limit_bucket%ROWTYPE;
BEGIN
  IF p_key_hash IS NULL OR p_key_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'rate_limit_key_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 604800 OR p_max IS NULL OR p_max < 0 OR p_consume IS NULL THEN
    RAISE EXCEPTION 'rate_limit_args_invalid' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.rate_limit_bucket AS b (key_hash, window_start, window_seconds, hits)
  VALUES (p_key_hash, v_now, p_window_seconds, 0)
  ON CONFLICT (key_hash) DO UPDATE
    SET window_start = CASE WHEN b.window_start + make_interval(secs => b.window_seconds) <= v_now THEN v_now ELSE b.window_start END,
        window_seconds = CASE WHEN b.window_start + make_interval(secs => b.window_seconds) <= v_now THEN p_window_seconds ELSE b.window_seconds END,
        hits = CASE WHEN b.window_start + make_interval(secs => b.window_seconds) <= v_now THEN 0 ELSE b.hits END
  RETURNING * INTO v_row;
  IF v_row.hits >= p_max THEN
    RETURN false;
  END IF;
  IF p_consume THEN
    UPDATE app.rate_limit_bucket SET hits = hits + 1 WHERE key_hash = p_key_hash;
  END IF;
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.rate_limit_hit(text, integer, integer, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.rate_limit_hit(text, integer, integer, boolean) TO accrora_app;
