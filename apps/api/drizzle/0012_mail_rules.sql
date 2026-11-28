-- E-posta gönderim sınırları (DECISIONS K50). 0000–0011 değiştirilmez.
--
-- mail_delivery yalnız iki SECURITY DEFINER fonksiyonla kullanılır: uygulama rolünün tabloya hiçbir
-- yetkisi yoktur ve RLS açıktır (politika yok). Tablo sahibi (accrora_owner) RLS'e tabi değildir.
--
-- app.reserve_mail: tek bir işlem kilidi altında son 1 saat / 24 saatteki gönderimleri sayar ve sınır
-- aşılmıyorsa bir 'pending' satır ekler. Kilit tüm ayırmaları sıraya koyar: eşzamanlı iki istek aynı
-- boş yeri ikisi birden alamaz. Sınırlar sırasıyla: alıcı (saat, gün), gönderen kullanıcı (saat, gün),
-- organizasyon (saat, gün), genel (saat, gün). Aşılan ilk sınırın adı döner ve satır eklenmez.
CREATE FUNCTION app.reserve_mail(
  p_kind text, p_recipient_hash text, p_sender text, p_tenant uuid, p_limits integer[]
) RETURNS TABLE (delivery_id uuid, limited_by text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
  v_now timestamptz;
  v_id uuid;
  c record;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('verification', 'password_reset', 'invitation') THEN
    RAISE EXCEPTION 'mail_kind_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_recipient_hash IS NULL OR p_recipient_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'mail_recipient_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_limits IS NULL OR cardinality(p_limits) <> 8 OR array_position(p_limits, NULL) IS NOT NULL
     OR EXISTS (SELECT 1 FROM unnest(p_limits) AS x WHERE x < 0) THEN
    RAISE EXCEPTION 'mail_limits_invalid' USING ERRCODE = 'P0001';
  END IF;
  -- Gönderen yalnız oturumdaki kullanıcı olabilir; organizasyon adına gönderimde o organizasyonun üyesi olmalı.
  IF p_sender IS NOT NULL AND p_sender IS DISTINCT FROM v_user THEN
    RAISE EXCEPTION 'mail_sender_mismatch' USING ERRCODE = 'P0001';
  END IF;
  IF p_tenant IS NOT NULL AND (p_sender IS NULL OR app.member_role(p_tenant) IS NULL) THEN
    RAISE EXCEPTION 'mail_sender_mismatch' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('accrora.mail_reserve', 0));
  -- Kilit alındıktan sonraki an: önceki sahibin eklediği satırlar artık görünür.
  v_now := clock_timestamp();

  SELECT
    count(*) FILTER (WHERE d.recipient_hash = p_recipient_hash AND d.created_at > v_now - interval '1 hour') AS r1,
    count(*) FILTER (WHERE d.recipient_hash = p_recipient_hash) AS r24,
    count(*) FILTER (WHERE p_sender IS NOT NULL AND d.sender_user_id = p_sender AND d.created_at > v_now - interval '1 hour') AS s1,
    count(*) FILTER (WHERE p_sender IS NOT NULL AND d.sender_user_id = p_sender) AS s24,
    count(*) FILTER (WHERE p_tenant IS NOT NULL AND d.tenant_id = p_tenant AND d.created_at > v_now - interval '1 hour') AS t1,
    count(*) FILTER (WHERE p_tenant IS NOT NULL AND d.tenant_id = p_tenant) AS t24,
    count(*) FILTER (WHERE d.created_at > v_now - interval '1 hour') AS g1,
    count(*) AS g24
  INTO c
  FROM public.mail_delivery d
  WHERE d.created_at > v_now - interval '24 hours';

  IF c.r1 >= p_limits[1] OR c.r24 >= p_limits[2] THEN
    RETURN QUERY SELECT NULL::uuid, 'recipient'::text; RETURN;
  END IF;
  IF p_sender IS NOT NULL AND (c.s1 >= p_limits[3] OR c.s24 >= p_limits[4]) THEN
    RETURN QUERY SELECT NULL::uuid, 'sender'::text; RETURN;
  END IF;
  IF p_tenant IS NOT NULL AND (c.t1 >= p_limits[5] OR c.t24 >= p_limits[6]) THEN
    RETURN QUERY SELECT NULL::uuid, 'organization'::text; RETURN;
  END IF;
  IF c.g1 >= p_limits[7] OR c.g24 >= p_limits[8] THEN
    RETURN QUERY SELECT NULL::uuid, 'global'::text; RETURN;
  END IF;

  INSERT INTO public.mail_delivery (kind, recipient_hash, sender_user_id, tenant_id, status, created_at)
  VALUES (p_kind, p_recipient_hash, p_sender, p_tenant, 'pending', v_now)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, NULL::text;
END;
$$;
--> statement-breakpoint

-- Gönderimin sonucu: yalnız 'pending' satır bir kez 'sent' veya 'failed' olur; hata yalnız kısa bir koddur.
CREATE FUNCTION app.finish_mail(p_id uuid, p_status text, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('sent', 'failed') THEN
    RAISE EXCEPTION 'mail_status_invalid' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.mail_delivery
     SET status = p_status,
         error_code = CASE WHEN p_status = 'failed' AND p_error ~ '^[A-Za-z0-9_]{1,40}$' THEN p_error
                           WHEN p_status = 'failed' THEN 'UNKNOWN' END,
         finished_at = clock_timestamp()
   WHERE id = p_id AND status = 'pending';
END;
$$;
--> statement-breakpoint

ALTER TABLE public.mail_delivery ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.mail_delivery FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reserve_mail(text, text, text, uuid, integer[]), app.finish_mail(uuid, text, text) TO accrora_app;
