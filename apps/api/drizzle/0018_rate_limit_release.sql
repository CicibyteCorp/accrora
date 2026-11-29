-- Hız sınırı inceleme düzeltmeleri (DECISIONS K78, K79). 0000–0017 değiştirilmez.
-- Giriş hakkı parola denetiminden önce atomik olarak ayrılır (app.rate_limit_hit, tüketerek); başarılı girişte
-- geri verilir (app.rate_limit_release), başarılı parola sıfırlamada hesabın kilidi kaldırılır (app.rate_limit_clear).
-- Satır silinmez: yalnız sayaç azaltılır veya sıfırlanır.
CREATE FUNCTION app.rate_limit_release(p_key_hash text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_key_hash IS NULL OR p_key_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'rate_limit_key_invalid' USING ERRCODE = 'P0001';
  END IF;
  -- Yalnız geçerli pencerede ve sıfırın üstündeyse: geri verme yeni pencerenin hakkını artıramaz.
  UPDATE app.rate_limit_bucket
     SET hits = hits - 1
   WHERE key_hash = p_key_hash AND hits > 0
     AND window_start + make_interval(secs => window_seconds) > clock_timestamp();
END;
$$;
--> statement-breakpoint
CREATE FUNCTION app.rate_limit_clear(p_key_hash text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_key_hash IS NULL OR p_key_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'rate_limit_key_invalid' USING ERRCODE = 'P0001';
  END IF;
  UPDATE app.rate_limit_bucket SET hits = 0 WHERE key_hash = p_key_hash;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.rate_limit_release(text), app.rate_limit_clear(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.rate_limit_release(text), app.rate_limit_clear(text) TO accrora_app;
